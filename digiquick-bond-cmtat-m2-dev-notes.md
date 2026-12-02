# DigiQuick bond 冷錢包 CMTAT：M2 註冊與身份開發紀錄

- 日期：2026-12-01
- 依據：[開發功能與工時估算](digiquick-bond-cmtat-dev-estimate.html) 的 M2、[整體改動說明](digiquick-bond-cmtat-vault-changes.md) 第 4.1、4.3、5 節
- 流程：[DigiQuick 開發流程](digiquick-development-workflow.md)
- Repo：`digiquick-api`、`digiquick-app`
- 分支：兩個 repo 都是 `v2/feature/m2-sign-up-identity`（從 `origin/v2/develop` 開；api 的基準已含 M0、M1）
- Commit：api `33f8427 feat: sign-up identities for bond issuers and institutional investors (M2)`；app `277c7bc feat: choose issuer or institutional investor at sign-up (M2)`
- PR：[digiquick-api#54](https://github.com/DigitalAssetClearingServiceLimited/digiquick-api/pull/54)、[digiquick-app#132](https://github.com/DigitalAssetClearingServiceLimited/digiquick-app/pull/132)，base 都是 `v2/develop`，說明互相連結
- 狀態：PR 已開，等待 CI、review 與合併（兩個 PR 要一起合併、一起部署）

M2 估算 7.5 人天（後端 3.5、APP 4），四項都已完成：

| 項目 | 估算 | 結果 |
| --- | --- | --- |
| 註冊頁身份選擇 | APP 2 | 完成 |
| 註冊後端 | 後端 2 | 完成 |
| 登入與身份權限 | 後端 1.5 | 完成 |
| 待審頁與登入導向 | APP 2 | 完成；投資人首頁先放佔位頁，內容在 M6 |

另外先做了 M3 的一小部分，避免 M2 上線後機構投資人走進發行方的流程（見第 1 節「先擋住的發行方流程」）。

## 1. digiquick-api

### 資料（migration `1789000002000-AddCompanyKindAndInvestors`）

| 表 | 改動 |
| --- | --- |
| `Companies` | 加 `kind`（`ISSUER`、`INVESTOR`，`NOT NULL DEFAULT 'ISSUER'`，有 CHECK）、`incorporationNo`（可為 null） |
| `Investors`（新） | `id`、`type`（`INDIVIDUAL`、`COMPANY`）、`companyId`（FK `Companies`，唯一）、`createdAt`。CHECK：`type = COMPANY` 時一定有 `companyId`，`INDIVIDUAL` 時一定沒有 |

- 既有公司由 DEFAULT 變成 `ISSUER`，狀態與權限不變。
- `Investors` 只放 M2 用得到的欄位；投資人資格與有效期限在 M3，第二階段的個人資料之後再加。
- 新模組 `core/investor/`（別名 `@@investor/*`，tsconfig 與 jest 都已加）：`Investor` model、`InvestorType`、`InvestorRepo`、`InvestorRepoModule`。

### 註冊（`signUp`）

`SignUpArgs` 加兩個欄位，都是選填，舊版前端不送也能用：

| 欄位 | 說明 |
| --- | --- |
| `kind: CompanyKind = ISSUER` | 不送就是發行方，與現在相同 |
| `incorporationNo: String` | 去頭尾空白，空字串視為 null，最長 64 |

檢查規則（`checkSignUpIdentity`，錯誤回 `UserInputError`）：

- `kind = INVESTOR` 時 `assetTypeIds` 必須剛好是 `[BOND]`。
- `kind = INVESTOR`，或 `assetTypeIds` 含 `BOND`，必須有 `incorporationNo`（冷錢包客戶申請要用）。只發其他資產的發行方可以不填。

同一個交易內：建立 `Company`（含 `kind`、`incorporationNo`）→ 機構投資人建立 `Investor(type = COMPANY)`，**不**建立 `CompanyAssetType`，所以不經過資產類別審核 → 建立第一位 `Customer`。email 衝突時整個交易回滾，不會留下公司或投資人。

`Company` GraphQL 型別加 `kind`、`incorporationNo`；`KycStep` 加 `REVIEWING_INVESTOR_ELIGIBILITY`、`VAULT_ONBOARDING`（前端待審頁要用）。

### 登入與 JWT

- `Customer` model 加 `companyKind`、`investorId`。`CustomerRepo`、`AccountRepo` 的查詢用 `leftJoinAndMapOne` 一併載入公司和投資人（`Customers.companyId` 沒有 FK，所以不用 TypeORM relation，也不用改 schema）。公司被軟刪除時仍載得到（查詢本來就 `withDeleted`）。
- JWT 的 `CustomerPayload` 加 `companyKind`、`investorId`。
- **舊 token**：token 續期是把舊 payload 重新簽名，M2 之前簽的 token 永遠不會有 `companyKind`。這些 token 都屬於 M2 之前就存在的公司（全是發行方），所以 `customerCompanyKind(payload)` 把缺少的值當成 `ISSUER`。新註冊的機構投資人一定拿到新格式的 token。
- `CustomerRepo.insert` 改成插入後重新查詢，回傳的 `Customer` 才帶得到 `companyKind`、`investorId`（之後加的員工帳號也拿到同一個 `investorId`）。

### `CompanyGuard`

`checkCompany(payload, companyId, { companyKinds })`，預設只放行 `ISSUER` 的 customer，不符回 `PermissionError('Invalid company kind.')`。admin 不受影響。目前只有 escrow 的公司提領地址 4 個 resolver 用它，都是發行方的操作，沿用預設值。之後投資人可用的操作明確傳 `companyKinds`。

### 先擋住的發行方流程（M3 的一部分）

M3 才會改寫機構投資人的 KYC 推導。M2 若只加註冊，機構投資人在公司 KYC 通過後會走到 `ASSIGNING_WALLET_ADDRESS`，admin 登記地址後就變成 `APPROVED`，可以建立資產。所以先做最小的阻擋：

| 位置 | 改動 |
| --- | --- |
| `Company.kycStatus` | 只有發行方會因為 `walletAddress` 變成 `APPROVED`；機構投資人在 M3 之前只會是 `PENDING`／`PENDED` |
| `Company.currentKycStep` | 機構投資人：公司 KYC 未通過 → `REVIEWING_COMPANY`；通過 → `REVIEWING_INVESTOR_ELIGIBILITY`（停在這步，M3 加資格審核與開戶） |
| `assignCompanyWalletAddress`、`assignCompanyAssetTypes`（admin） | 對機構投資人回錯誤 |
| `requestNewAssetTypes`、建立資產（`CreateAssetResolverBase.checkEligibility`） | 要求 `kind = ISSUER` |

發行方的推導完全沒變；`company.repo.ts` 的 SQL 篩選沒改（機構投資人沒有 `walletAddress`，結果與 model 一致），依 `kind` 篩選和 `vaultOnboardingStatus` 留給 M3。

### `api.graphql`

照 M1 的做法只加本次的型別。實際用 Node 16 啟動 main 產生 schema，比對 `Company`、`CompanyKind`、`KycStep`、`SignUpArgs` 四段與手改的內容完全一致。

## 2. digiquick-app

| 位置 | 改動 |
| --- | --- |
| `pages/signUp/index.tsx` | 勾選 Bond 時出現「Issue／Invest (institutional investor)」，沒選不能確認。選 Invest：只留 Bond，其他資產類別取消並停用，隱藏「Skip for Now」 |
| `SignUpAssetTypeBtn` | 加受控的 `active`（原本自己記狀態，外部清掉選項時畫面不會更新） |
| `SignUpConfirmAssetTypeBtn` | 確認視窗顯示身份，把 `kind` 帶到下一頁 |
| `pages/signUp/basicInfo.tsx`、`basicInfoFieldConfigs.tsx` | 加「Certificate of Incorporation Number」；投資人或選了 Bond 時必填；送出 `kind`、`incorporationNo` |
| `pages/signUp/pending.tsx`、`components/SignUp/KycProgress.tsx` | 依身份顯示 KYC 進度。發行方：公司審查 → 資產類別審核 → 錢包設定；機構投資人：公司審查 → 投資人資格審核 → 託管錢包開戶 |
| `utils/companyKind.ts` | `isInvestorCompany`、`homePath`（發行方 `/company`、機構投資人 `/investor`）、`ALL_COMPANY_KINDS` |
| `KycLayout`、`LogInForm` | `APPROVED` 時依身份導向 `homePath` |
| `AuthLayout` | 加 `companyKinds`，預設只給發行方；身份不符導回自己的首頁。`/account`、`/company`、`/setting`、`/terms` 兩種身份都可進 |
| `pages/investor/index.tsx` | 投資人首頁佔位頁（可認購債券列表在 M6） |
| 導覽列與選單 | 機構投資人顯示「Bonds」，不顯示資產選單和 Destination；logo 連到自己的首頁 |
| `/company` | 機構投資人不顯示資產類別與 Digital Signature Address；有 `incorporationNo` 時顯示 |
| `fragments.ts` | `CompanyFragment` 加 `kind`、`incorporationNo`、`currentKycStep` |
| `utils/hooks/types.ts`、`possibleTypes.ts` | codegen 產生，沒有手改 |

**codegen**：dev API 還沒有 M2，所以對本機啟動的 api（本分支）跑 codegen。產出除了 M2，也包含 api `v2/develop` 已合併、前端還沒更新的差異：M1 的冷錢包型別、`addAdminAccount` 改成 union、bond 欄位順序。`types.ts` 照 repo 的格式跑過 prettier；`possibleTypes.ts` 原本是未格式化的產物，commit 時 pre-commit hook 的 prettier 把它也格式化了，內容只多了 `AddAdminAccountReponse`。

## 3. 驗證

| 項目 | 結果 |
| --- | --- |
| api `yarn test` | 11 suites、107 tests 全過（新增 22 個單元測試）；整合測試預設跳過 |
| api 整合測試（真的 Postgres） | 8 個全過：發行方註冊、機構投資人註冊（沒有資產類別、一筆 `Investor`、`AccountRepo` 與 `CustomerRepo` 都帶 `companyKind`／`investorId`）、之後加的員工帳號、email 衝突時回滾、軟刪除公司、既有資料預設 `ISSUER`、DB 約束、migration revert 再重跑 |
| 實際啟動 api main（Node 16） | GraphQL 註冊機構投資人 → 登入 → JWT 有 `companyKind: INVESTOR`、`investorId`；`me.company.kind` 正確；投資人選 FUND、bond 發行方沒填 `incorporationNo` 都被擋；不送 `kind` 的舊客戶端照舊建立 `ISSUER` |
| app 瀏覽器操作（headless Chrome + `next dev` + 本機 api） | 選 Invest 後其他類別停用；表單沒填 `incorporationNo` 被擋，填了送出後 DB 為 `INVESTOR`、值已去空白、一筆 `Investor`、沒有資產類別；登入後待審頁顯示「公司審查完成、投資人資格審核中」；未核准的投資人開 `/bond` 被導回待審頁；已核准發行方登入到 `/company`，開 `/investor` 被導回 `/company`；發行方 Bond+Fund 的組合照舊可選 |
| api `yarn build main`、`yarn build listener` | 成功 |
| app `yarn build`（含 `next export`） | 成功 |
| eslint（`--max-warnings 0`）、prettier、`tsc --noEmit` | 本次改動的檔案都通過；api 唯一的警告 `_attributes` 是既有的 |

整合測試的執行方式：

```bash
cd digiquick-api
COMPANY_IT_DATABASE_URL=postgres://<user>:<password>@127.0.0.1:5432/digiquick_company_it \
yarn test core/company/test
```

本機 `dq-postgres` 多建了 `digiquick_company_it` 給整合測試用，沒有動到 `digiquick`。

限制：

- 機構投資人在 M3 之前不會變成 `APPROVED`，所以「核准後導到 `/investor`」和投資人的導覽列只能在 M3 之後實際走到；目前用已核准的發行方驗證了反方向的導向。
- 本機 Node 26 載入 `jsonwebtoken` 會失敗（M1 紀錄過的既有問題），引用 `TokenManager` 的整合測試和啟動 main 都用 Node 16。
- 本機 Mailgun 是假 key：註冊後寄驗證信失敗會讓 main 結束（未處理的 rejection，既有問題）。驗證時用 `--unhandled-rejections=warn` 啟動。

## 4. 環境變數與 migration

- 環境變數：無
- 資料庫 migration：`1789000002000-AddCompanyKindAndInvestors`，`Companies` 加兩欄、新增 `Investors`。既有資料不需要手動處理，app 啟動時自動執行。
- 部署順序：api 先上、app 還是舊版時，舊版註冊頁照常可用，**但選了 Bond 的發行方會因為沒有 `incorporationNo` 被擋**，直到新版 app 上線。兩個 PR 最好一起合併、一起部署到 dev。

## 5. 待決定與後續

- [ ] api #54、app #132 指定 reviewer。JWT payload、`CompanyGuard` 與舊 token 的 `ISSUER` 預設屬於權限改動，找熟悉 account／company 模組的同事。
- [ ] `incorporationNo` 的格式：目前只限制長度 64。Aegis 的欄位規則確定後再加。
- [ ] `incorporationNo` 對只發其他資產的發行方是選填；之後申請新增 bond 資產類別時是否要求補填，M3 開戶前決定（開戶申請一定要有）。
- [ ] 既有已核准 bond 的公司沒有 `incorporationNo`，M3 由 admin 觸發開戶前要補，需要一個 admin 編輯欄位或 migration 腳本。
- [ ] 其他直接用 `payload.companyId`、沒有經過 `CompanyGuard` 的 customer resolver（資產、申請等）還沒逐一檢查 `companyKind`。目前機構投資人無法核准，也沒有資產類別，碰不到這些操作；建議排進 M11 權限一起處理（M0 留下的待辦清單相同）。
- [ ] 同一家公司能否兼任發行方與投資人（改動說明第 10 節）：目前照「只能選一種身份」實作。
- 下一步：M3 公司 KYC 改寫與冷錢包開戶。把第 1 節的 `TODO(M3)` 換成完整推導（`vaultOnboardingStatus`、投資人資格審核、`VAULT_ONBOARDING`），admin 公司列表加 `kind` 篩選。
