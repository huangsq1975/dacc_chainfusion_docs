# DigiQuick bond 冷錢包 CMTAT：M3 公司 KYC 改寫與冷錢包開戶開發紀錄

- 日期：2026-12-01
- 依據：[開發功能與工時估算](digiquick-bond-cmtat-dev-estimate.html) 的 M3、[整體改動說明](digiquick-bond-cmtat-vault-changes.md) 第 4.2、4.3、7.1、8 節、[串接指南 v0.7](digiquick-integration-guide-v0.7.md) 第 7.1、7.2 節
- 流程：[DigiQuick 開發流程](digiquick-development-workflow.md)
- Repo：`digiquick-api`、`digiquick-admin`（`digiquick-app` 不用改：M2 的待審頁已經會顯示 `REVIEWING_INVESTOR_ELIGIBILITY`、`VAULT_ONBOARDING`）
- 分支：兩個 repo 都是 `v2/feature/m3-company-kyc-vault-onboarding`（從 `origin/v2/develop` 開；api 的基準 `999c1d6` 已含 M0–M2）
- Commit：api `6334140 feat: company KYC rewrite and cold-wallet onboarding (M3)`、`77a2b00 fix: wallet address step for bond issuers until M4, serialize KYC reviews`、`162dffb fix: one lock order for onboarding, one KYC-approved email`（兩輪 review 修正，見第 6 節）；admin `a06a528 feat: KYC pages for issuers and institutional investors, cold-wallet onboarding (M3)`
- PR：[digiquick-api#55](https://github.com/DigitalAssetClearingServiceLimited/digiquick-api/pull/55)、[digiquick-admin#123](https://github.com/DigitalAssetClearingServiceLimited/digiquick-admin/pull/123)，base 都是 `v2/develop`，說明互相連結
- 狀態：兩輪 review 共 7 個問題已修正並在 PR 留言回覆，等待重新檢查與合併（兩個 PR 最好一起合併）

M3 估算 17 人天（後端 13、admin 4）：

| 項目 | 估算 | 結果 |
| --- | --- | --- |
| KYC 狀態推導改寫 | 3 | 完成 |
| 機構投資人資格審核 | 2 + admin 2 | 完成 |
| 冷錢包開戶 | 4 | 完成 |
| admin KYC 頁 | admin 2 | 完成 |
| 發行權限檢查 | 1 | 完成；bond 改走冷錢包的那一步留給 M4（見第 1 節） |
| 既有資料 migration | 1 | 完成 |
| 單元測試 | 2 | 完成，另加整合測試 |

## 1. digiquick-api

### 資料（migration `1789000003000-AddVaultOnboarding`）

| 表 | 內容 |
| --- | --- |
| `Companies` | 加 `vaultOnboardingStatus`（`NOT_STARTED`、`IN_PROGRESS`、`COMPLETED`、`REJECTED`，CHECK），既有公司都是 `NOT_STARTED` |
| `InvestorEligibilityReviews`（新） | 機構投資人資格審核紀錄：`investorId`、`isPassed`、`category`、`validUntil`、`comment`、`reviewerId` |
| `VaultClients`（新） | 冷錢包客戶：`kind`（ISSUER／INVESTOR）、`clientType`、發行方的 `companyId` 或投資人的 `investorId`（CHECK 二選一，各自唯一）、`externalId`（唯一）、`clientId`（唯一）、`status`、`attempt`、目前這次的 `businessIntentId`、`requestedBy` |
| `VaultWallets`（新） | 客戶的錢包：`purpose`（ADMIN、MAKER、CUSTODIAN、ISSUANCE_HOLDING、CUSTODY）、`network`、`baseReferenceId`、`walletId`（唯一）、`address`、`status` |

- 既有公司的 `kycStatus` 不變。已核准 bond 的既有公司 `currentKycStep` 會變成 `VAULT_ONBOARDING`，但 **不自動送開戶申請**，由 admin 逐家觸發（改動說明第 4.3 節）。
- 新模組 `core/vault-onboarding/`（別名 `@@vault-onboarding/*`，tsconfig 與 jest 都已加）。

### KYC 狀態推導（`core/company/models/company.ts`）

照改動說明第 4.3 節的表：

| 順序 | 發行方 | 機構投資人 |
| --- | --- | --- |
| 1 | 沒有通過的 `KycRecord` → `REVIEWING_COMPANY` | 同左 |
| 2 | 有未審的資產類別 → `REVIEWING_ASSET_TYPES` | 最近一次資格審核沒通過 → `REVIEWING_INVESTOR_ELIGIBILITY` |
| 3 | 核准了在 TokenFactory 建立的資產類別（`issuanceChannelOf`；M4 之前包括 bond），或一個都沒核准（沿用 M3 之前的行為），且沒有 `walletAddress` → `ASSIGNING_WALLET_ADDRESS` | — |
| 4 | 核准了 bond 且開戶未完成 → `VAULT_ONBOARDING` | 開戶未完成 → `VAULT_ONBOARDING` |
| 5 | `FINISHED` | `FINISHED` |

- `kycStatus = APPROVED`：發行方是 `walletAddress` 有值，或公司 KYC 通過且開戶完成；機構投資人是公司 KYC 通過且開戶完成。`PENDED` 的判斷不變。
- `company.repo.ts` 的 `kycStatus`、`awaitingKyc` SQL 改成同一套規則（`APPROVED_SQL`），模型和 SQL 旁邊都註明要一起改。
- `companies` 查詢加 `kind` 和 `awaitingVaultOnboarding`（公司 KYC 通過、已核准 bond 或投資人資格、開戶未完成；含還沒開始的既有公司）。
- 「哪些資產類別走冷錢包」集中在 `VAULT_ASSET_TYPES = [BOND]`（`core/company/models/issuance-channel.enum.ts`）。

### 發行權限（`Company.issuanceBlocker`）

`base.create-asset-resolver.ts` 改用 `company.issuanceBlocker(assetTypeId, issuanceChannelOf(assetTypeId))`：發行方、`APPROVED`、該資產類別已核准，再依發行管道檢查：TokenFactory 要有 `walletAddress`，冷錢包 CMTAT 要開戶完成。

**bond 目前仍然回傳 `TOKEN_FACTORY`**（`issuanceChannelOf`，有 `TODO(M4)`）。原因是 M4 之前建立 bond 仍會產生 `AssetSignature`、走 TokenFactory 部署，需要 `walletAddress`；若現在就改成檢查開戶，只開戶、沒有 `walletAddress` 的發行方會建出壞掉的 bond。M4 改成 `VAULT_CMTAT` 時，這裡改一行即可，檢查邏輯和測試已經寫好。

KYC 的「要不要錢包地址」也依 `issuanceChannelOf` 判斷（review 修正，第 6 節）：M4 之前只申請 bond 的發行方也有 `ASSIGNING_WALLET_ADDRESS` 步驟，開戶同時進行；admin 登記錢包地址後才能建立 bond。M4 切換後這一步自動消失，就是第 4.3 節表上「bond 只需開戶」的行為。

`requestNewAssetTypes` 照 M2：只限發行方、`APPROVED`。

### 機構投資人資格審核

- mutation `reviewInvestorEligibility(companyId, action, category, validUntil, comment)`，權限 `MANAGE_KYC`。只在 `currentKycStep = REVIEWING_INVESTOR_ELIGIBILITY` 時可用；被 pend 後仍停在這一步，可以再審。
- `category` 先是自由文字：資格門檻（機構或法團專業投資者、要收哪些證明）還沒定（改動說明第 10 節）。
- 通過時在同一個交易內開始開戶。
- `validUntil` 只記錄，不影響 KYC 步驟；到期後能不能認購在 M6 認購時檢查。
- `Company.investorEligibility`（最近一次審核）只給 admin（`VIEW_KYC`／`VIEW_COMPANIES`），其他人拿到 null。

### 冷錢包開戶（`VaultOnboardingService`）

| | 發行方 | 機構投資人 |
| --- | --- | --- |
| 觸發 | 資產類別審核把 bond 從未核准改成核准時（新公司在 KYC 第 2 步，既有公司在申請新資產類別被核准時）；或公司 KYC 通過時，bond 已先核准 | 資格審核通過時 |
| 客戶申請 | `kind: ISSUER`、`clientType: COMPANY`、`externalId: issuer-<companyId>` | `kind: INVESTOR`、`clientType: COMPANY`、`externalId: investor-<investorId>` |
| 錢包 | admin、maker、custodian、issuance holding | custody |

- 觸發和審核在同一個 DB 交易內建立 `BusinessIntent`（`type = VAULT_ONBOARDING`），commit 後才送出。沒有 `incorporationNo` 的公司不自動開始（M2 之前註冊的公司），由 admin 補上後開始。
- 流程：意圖先只有客戶申請（`sealed = false`）；拿到 `clientId` 後，在同一個交易內建立錢包紀錄並 `appendRequests(..., { seal: true })`。
- referenceId 用 `VaultClients.id` 組成，長度與公司 ID 無關：`dq-onb-<id>-a<attempt>-client`、`dq-onb-<id>-a<attempt>-wallet-<purpose>`。
- 結果由 `syncIntent(intentId)` 套用：先鎖 `VaultClients` 那一列再讀，全部從資料庫重算（客戶 ID、錢包 ID 與地址、狀態），所以 webhook、輪詢的先後與重複都不影響結果。`Company.vaultOnboardingStatus` 在同一個交易內更新。
- 觸發來源：M1 的 `vault.request-changed`、`vault.intent-changed` 事件。webhook 在 main、輪詢在 listener，**兩個 app 都要載入 `VaultOnboardingModule`**（已加）。事件處理器會接住所有錯誤，不會讓 process 因未處理的 rejection 結束。
- 安全網：listener 新增 cron「Sync Cold-Wallet Onboarding」，跟對帳 cron 同一個時間設定，重新套用進行中的開戶（例如事件剛好在 process 重啟時遺失）。只在冷錢包設定存在時註冊。
- 開戶讓公司從非 `APPROVED` 變成 `APPROVED` 時發出既有的 `KycApprovedEvent`（寄「KYC 通過」信），admin 用 `requestedBy`。已經是 `APPROVED` 的既有發行方開戶完成時不再寄。
- 狀態：客戶和所需錢包都完成 → `COMPLETED`；這次的請求有被拒或失敗（不算已被重送取代的）或意圖 `FAILED` → `REJECTED`；其他 → `IN_PROGRESS`。

被拒後的處理（改動說明第 4.2 節「沿用原 externalId、換新的 referenceId」）：

1. 在例外佇列重送（M1 的 `retryVaultRequest(newReference: true)`）：referenceId 加 `-r1`，body 原樣（同一個 `externalId`），開戶回到 `IN_PROGRESS`。
2. 或先關閉例外（`resolveVaultRequestException`），意圖變 `FAILED`，再用 `startCompanyVaultOnboarding` 開始新的一次（`attempt + 1`）。已有 `clientId` 時只補還沒完成的錢包。這次還有進行中或開著例外的請求時會被拒絕，避免兩次同時進行。

admin mutation `startCompanyVaultOnboarding(companyId, incorporationNo)`，權限 `MANAGE_KYC`：給既有已核准 bond 的公司開戶，以及被拒後重新開始。`incorporationNo` 只在公司原本沒有時填入。

`Company.vaultOnboarding`（客戶、錢包、這次的意圖 ID）只給 admin，其他人拿到 null。客戶端只看得到 `vaultOnboardingStatus`。

### 設定

- 新環境變數 `AEGIS_VAULT_NETWORK`（main、listener，選填）：開戶時建錢包的網路，預設 `CONFLUX_MAINNET`；dev／stg 用 `CONFLUX_TESTNET`。
- 冷錢包沒設定時仍會建立開戶意圖與請求，但不會送出（M1 的行為）；設定好之後 listener 會送出。

### 其他

- M1 的 `VaultRequestService.sealIntent` 加上可選的 `transaction` 參數（跟 `createIntent`、`appendRequests` 一致）。
- `KycService.reviewCompany` 改成在交易內寫審核紀錄並觸發開戶，回傳重新讀取的公司。
- `api.graphql`：只加這次的型別、欄位和 mutation，內容與產生的 schema 逐段比對一致（M1、M2 同樣做法）。

## 2. digiquick-admin

- **Pending KYC 頁** 分三個分頁：
  - Issuers（`kind: ISSUER, awaitingKyc: true`）：保留資產類別篩選。
  - Institutional Investors（`kind: INVESTOR, awaitingKyc: true`）：顯示註冊號碼，第 2 步是「REVIEW ELIGIBILITY」。
  - Cold-Wallet Onboarding（`awaitingVaultOnboarding: true`）：包含已用錢包地址核准、但還沒開戶的既有 bond 發行方。
  - 每列加「Current Step」；動作依步驟顯示：審核公司、審核資產類別、審核資格、登記錢包地址、開戶。
- **資格審核視窗**：類別、有效期限（YYYY-MM-DD）、備註；pend 必須填原因；顯示上次被 pend 的原因。
- **開戶視窗**（`components/VaultOnboarding/VaultOnboardingBtn.tsx`）：狀態、externalId、Aegis clientId、第幾次、各錢包的網路與地址、這次的請求（含 Aegis 審核關卡與被拒原因）。請求有開著的例外時可以「RESEND (NEW REFERENCE)」、重試次數用完時「RETRY」、填備註後「CLOSE WITHOUT RESENDING」；可以開始時顯示「START ONBOARDING」／「START AGAIN」，公司沒有註冊號碼時要先填。
- **公司列表**：加「Type」、「Cold Wallet」欄與類型篩選；錢包地址有值就顯示（原本只在 `FINISHED` 顯示，開戶期間會看不到）；資產類別欄在 `VAULT_ONBOARDING` 也顯示；機構投資人不顯示新增資產類別按鈕。
- hooks：`useReviewInvestorEligibility`、`useStartCompanyVaultOnboarding`、`useRetryVaultRequest`、`useResolveVaultRequestException`、`useVaultRequests`；`CompanyFragment` 加 `kind`、`incorporationNo`、`vaultOnboardingStatus`、`investorEligibility`、`vaultOnboarding`。
- `utils/hooks/types.ts` 用 codegen 對本機 API 重新產生（再跑 prettier）。差異是 M1–M3 的新型別，另有 bond 幾個欄位的順序被排序，內容沒變。
- 權限沿用既有的 `VIEW_KYC`、`MANAGE_KYC`（審核、開始開戶）和 `VIEW_WALLETS`、`MANAGE_WALLETS`（查看、重送、關閉冷錢包請求）。改動說明第 5 節的 `MANAGE_INVESTOR_KYC` 等新權限項還沒加（見第 5 節）。

## 3. 驗證

| 項目 | 結果 |
| --- | --- |
| api `yarn test` | 14 suites、132 tests 全過；新增 KYC 推導（發行方 9 種情況、機構投資人 4 種）、發行權限、開戶規劃與狀態推導、`adminCan` 的單元測試 |
| api 開戶整合測試（真的 Postgres + mock server，`core/vault-onboarding/test`） | 8 個情境全過：bond 發行方核准 bond 後自動開戶（客戶 + 4 個錢包，經 webhook）；bond 加基金的發行方（錢包地址與開戶兩步分開、bond 先於公司核准）；機構投資人資格 pend 後再核准、開戶；客戶申請被拒後由 admin 換 referenceId 重送；錢包被拒、關閉後開始第 2 次只補缺的錢包；既有 bond 發行方不自動開戶、補註冊號碼後由 admin 開始；不能重複開始；安全網 cron 不重複建立請求 |
| M1 冷錢包整合測試 | 15 個全過 |
| M2 註冊整合測試 | 8 個全過（migration 還原測試改成先還原 M3 再還原 M2） |
| `yarn build main`、`yarn build listener`、`tsc --noEmit`、eslint | 通過（eslint 只有整合測試裡 non-null assertion 的 warning，跟 M1 測試一樣） |
| admin `yarn build`、`tsc`、`eslint --max-warnings 0`、prettier | 通過 |
| 端對端（本機 main + mock server webhook + admin UI，headless Chrome） | 審核 bond → 開戶進行中；投資人資格不填原因不能 pend、核准後開戶；既有發行方沒有註冊號碼時擋下，填了之後開始；mock 核准兩個客戶、拒絕一個；開戶分頁顯示被拒、看得到 Aegis 的原因，按 RESEND 後回到進行中，mock 核准後完成；公司列表顯示 4 個錢包地址、類型與開戶狀態 |

整合測試的執行方式（資料庫名稱必須以 `_it` 結尾；mock server 用 `fetch`，要用 Node 18 以上執行 jest）：

```bash
cd digiquick-api
ONBOARDING_IT_DATABASE_URL=postgres://<user>:<password>@127.0.0.1:5432/digiquick_onboarding_it \
VAULT_IT_MOCKSERVER_DIR=../mockserver \
yarn test core/vault-onboarding/test
```

本機的 `dq-postgres` 容器多建了 `digiquick_onboarding_it` 給整合測試用。

## 4. 環境變數與 migration

- 環境變數：新增 `AEGIS_VAULT_NETWORK`（main、listener，選填，預設 `CONFLUX_MAINNET`）。
- 資料庫 migration：`1789000003000-AddVaultOnboarding`，`Companies` 加一欄、新增三張表。app 啟動時自動執行；既有資料不需要手動處理。
- 上線後要人工做的事：在 admin 的 Cold-Wallet Onboarding 分頁，逐家替已核准 bond 的既有發行方開戶（沒有註冊號碼的要先補）。
- 部署順序：api 先上、admin 還是舊版時，新步驟（資格審核、開戶）在舊 admin 沒有按鈕，但不會壞；兩個 PR 最好一起合併。

## 5. 待決定與後續

- [ ] 機構投資人資格門檻與要收的證明（改動說明第 10 節）：決定後把 `category` 改成選項，必要時加上傳證明。
- [ ] `MANAGE_INVESTOR_KYC` 等新 `AdminAction`（改動說明第 5 節）：目前沿用 `MANAGE_KYC`。新增權限項要改 DB enum 和權限管理頁，建議排進 M11 權限。
- [ ] 同一家公司能否兼任發行方與機構投資人：目前一家公司只有一種身份，`VaultClients` 依身份各自唯一。如果要兼任，要讓同一家公司有兩個客戶。
- [ ] 投資人資格的 `validUntil` 到期處理：M6 認購時檢查；要不要到期通知、自動回到審核步驟另外決定。
- [ ] M4 把 `issuanceChannelOf(BOND)` 改成 `VAULT_CMTAT`。在那之前，只申請 bond 的發行方仍要登記錢包地址（第 1 節）；M4 時 `kyc-derivation.spec.ts` 裡模擬 M4 的測試就是切換後的預期。
- [ ] Aegis 的錢包建立結果目前照 mock 讀 `result.walletId`、`result.address`。Aegis dev 環境可用後確認欄位名稱。
- [ ] admin 的完整例外佇列頁面（M1 留下的）仍未做；開戶相關的例外可以先在開戶視窗處理。

## 6. Review 修正（2026-12-01）

### 第一輪

第一輪 review（api #55、admin #123）找到 4 個問題，暫緩合併。修正在 api commit `77a2b00`，admin 不用改。

| 問題 | 原因 | 修正 |
| --- | --- | --- |
| 只申請 bond 的新發行方開戶完成後，公司列表錢包地址欄是 N/A、沒有登記入口，但 M3 建立 bond 仍要求錢包地址 | KYC 推導把 bond 當成只走冷錢包，`ASSIGNING_WALLET_ADDRESS` 只看 bond 以外的資產類別；建立資產的檢查卻依 `issuanceChannelOf`（M4 之前 bond 是 TokenFactory） | 「要不要錢包地址」也改依 `issuanceChannelOf`。M4 之前 bond 發行方會有錢包地址步驟，admin 的「ASSIGN WALLET」按鈕本來就依步驟顯示 |
| 兩位 admin 從同一個待審狀態審資格：先核准、開戶已開始，後送出的 PEND 仍被接受，變成資格未通過但已開戶、KYC 為 APPROVED | 步驟檢查用的是交易外、審核前讀到的公司資料 | 先鎖公司那一列、重新讀取，再檢查步驟；後到的審核被拒絕 |
| 公司 KYC 與 bond 資產類別同時核准，兩筆都成功但開戶停在 `NOT_STARTED` | 兩個交易各自看不到對方還沒提交的變更，都判斷「還不到開戶」 | 公司審核、資產類別審核都先鎖公司再依已提交的狀態判斷；後執行的一定看得到前一筆並開始開戶。共用邏輯在 `VaultOnboardingService.approvingAssetTypes` |
| 後台直接指派 bond（`assignCompanyAssetTypes`）會把 bond 設為已核准，卻不開始開戶 | 這條路徑沒有呼叫開戶 | 改成單一交易，走同一個 `approvingAssetTypes`；指派其他類別不會重複開始 |

回歸測試：

- 問題 1：`kyc-derivation.spec.ts` 改成 M4 之前的預期（先錢包地址），另加模擬 M4 切換（`issuanceChannelOf(BOND) = VAULT_CMTAT`）的測試保留原本的預期；開戶整合測試的 bond 發行方案例改成開戶完成後仍是錢包地址步驟，登記後才 `FINISHED`。
- 問題 2–4：開戶整合測試各加一個（兩個資格審核併發、5 家公司的公司審核與 bond 審核併發、後台指派 bond）。先在修正前的服務程式上確認 3 個都失敗，修正後通過。
- 修正後：`yarn test` 133 個、開戶整合測試 11 個、M1 15 個、M2 8 個、`yarn build main`、`yarn build listener`、eslint、prettier 都通過。

### 第二輪

第二輪 review 確認上面 4 個問題已修好，另外找到 3 個問題。修正在 api commit `162dffb`，admin 仍不用改。

| 問題 | 原因 | 修正 |
| --- | --- | --- |
| 重送與重新開戶同時進行時死鎖（PostgreSQL 40P01），重新開戶失敗 | `syncIntent` 先鎖 `VaultClients` 再更新 `Companies`；`start()` 先鎖 `Companies` 再鎖 `VaultClients` | `syncIntent` 先從意圖的 `subjectId`（公司 ID）鎖住公司，再鎖客戶。開戶相關流程一律照「`Companies` → `VaultClients` → 意圖」的順序 |
| 先完成冷錢包開戶、再補登錢包地址，「KYC 通過」信寄兩次 | 登記錢包地址一律發 `KycApprovedEvent` | 在公司鎖內比較登記前後的 `kycStatus`，只有讓公司變成 `APPROVED` 時才發 |
| 資格並行測試依賴提交順序 | PEND 先提交時步驟仍是資格審核，接著的 APPROVE 是合理的重新審核，測試預期錯了 | 改成兩個固定順序的測試，加上依實際提交順序檢查的並行測試（4 家公司），並確認不會出現「資格未通過但已開戶」 |

回歸測試：

- 鎖的順序：另一個交易先鎖住公司讓 `syncIntent` 等待，再用 `FOR UPDATE NOWAIT` 確認它沒有握著 `VaultClients` 的鎖。修正前得到 55P03，修正後通過。另有重送、重新開戶、同步同時執行的測試，重新開戶以 `VaultOnboardingError` 被拒，不會死鎖。
- 核准信：bond 發行方開戶完成後登記錢包地址，`KycApprovedEvent` 只有一個（修正前兩個）。
- 修正後：開戶整合測試 15 個、`yarn test` 133 個、M1 15 個、M2 8 個、`yarn build main`、`yarn build listener` 都通過。
