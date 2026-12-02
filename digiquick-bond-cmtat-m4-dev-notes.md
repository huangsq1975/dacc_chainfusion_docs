# DigiQuick bond 冷錢包 CMTAT：M4 bond 資料與審核流程改造開發紀錄

- 日期：2026-12-01
- 依據：[開發功能與工時估算](digiquick-bond-cmtat-dev-estimate.html) 的 M4、[整體改動說明](digiquick-bond-cmtat-vault-changes.md) 第 3、6、6.1、8 節、[串接指南 v0.7](digiquick-integration-guide-v0.7.md) 第 7.3 節
- 流程：[DigiQuick 開發流程](digiquick-development-workflow.md)
- Repo：`digiquick-api`、`digiquick-app`、`digiquick-admin`
- 分支：三個 repo 都是 `v2/feature/m4-bond-data-review`（從 `origin/v2/develop` 開；已含 M0–M3）
- Commit：api `d8e81f9 feat: bonds on the cold-wallet CMTAT channel, two-person review (M4)`；app `a385ff4`、admin `6368f77 feat: bonds issued on the cold wallet (M4)`
- PR：[digiquick-api#56](https://github.com/DigitalAssetClearingServiceLimited/digiquick-api/pull/56)、[digiquick-app#133](https://github.com/DigitalAssetClearingServiceLimited/digiquick-app/pull/133)、[digiquick-admin#124](https://github.com/DigitalAssetClearingServiceLimited/digiquick-admin/pull/124)，base 都是 `v2/develop`，說明互相連結
- 狀態：PR 已開，等待 review 與合併（三個 PR 要一起合併、一起部署）

M4 估算 12 人天（後端 7、admin 2.5、APP 2.5）：

| 項目 | 估算 | 結果 |
| --- | --- | --- |
| 資料欄位 | 1.5 | 完成 |
| bond 狀態機 | 2 | 完成 |
| 建立 bond | 1.5 | 完成 |
| admin 雙人覆核 | 2 + admin 1.5 | 完成 |
| admin bond 詳情調整 | admin 1 | 完成（第三方指派見第 1 節） |
| APP 提交 bond | APP 2.5 | 完成 |

## 1. digiquick-api

### 發行管道切換

`issuanceChannelOf(BOND)` 改回傳 `VAULT_CMTAT`（M3 留下的 `TODO(M4)`）。影響：

- 新 bond 一律走冷錢包。建立前要求公司冷錢包開戶完成，不再要求錢包地址。
- KYC：只申請 bond 的發行方不再有 `ASSIGNING_WALLET_ADDRESS` 步驟；開戶完成就是 `FINISHED`。同時申請其他資產的發行方仍要登記錢包地址。
- **M4 之前用錢包地址核准、但還沒開戶的 bond 發行方，上線後要先開戶才能建立新 bond**（admin 在 Pending KYC →「Cold-Wallet Onboarding」分頁開始）。
- 既有 bond（`Assets.issuanceChannel` 預設 `TOKEN_FACTORY`）照舊走 TokenFactory 流程，不受影響。

### 資料（migration `1789000004000-AddBondVaultIssuance`）

| 表 | 內容 |
| --- | --- |
| `Assets` | 加 `issuanceChannel`（`TOKEN_FACTORY`、`VAULT_CMTAT`，CHECK，預設 `TOKEN_FACTORY`） |
| `BondAssets` | 加 `issuanceStatus`（CHECK）、`decimals`（0–18）、`tokenIdentifier`（CMTAT 的 `tokenId`）、`termsName`、`termsFileId`、`termsDocumentId`（M5 填）、`onChainInformation`、`isin`、`recordDate` |
| `BondIssuanceStatusLogs`（新） | 每次 `issuanceStatus` 變更：舊狀態、新狀態、事件、操作人角色與 ID、備註、時間 |
| `BondReviewApprovals`（新） | 雙人覆核的 admin 核准，`(assetId, reviewerId)` 唯一 |

- CMTAT 的 `name`、`symbol` 沿用 `Assets.tokenName`、`tokenSymbol`，不另存。
- `tokenId` 在 DB 與 GraphQL 叫 `tokenIdentifier`，避免跟既有的 `token.tokenId`（TokenFactory NFT）混淆；送冷錢包時對應部署 body 的 `tokenId`。

### 狀態機（`core/asset/models/bond-issuance-status.enum.ts`）

- `BondIssuanceStatus` 照改動說明第 6 節的狀態圖，轉移規則寫成表（`BOND_ISSUANCE_TRANSITIONS`）。
- `BondIssuanceService` 是 `issuanceStatus` 唯一的寫入者：鎖住 bond 那一列、檢查目前狀態與轉移是否允許、更新、寫 log，都在呼叫者的交易內。
- 共用的 `AssetStatus` 不加新值。`BondAsset.status` 對冷錢包 bond 改讀 `issuanceStatus`：審核四個狀態原樣對應，`APPROVED` 之後一律 `DEPLOYED`。
- `asset-query.repo.ts` 的狀態篩選：
  - 簽名與 TokenFactory 的狀態（`AWAITING_*_SIGNATURE`、`AWAITING_MINTING`…`SETTING_TIME_INTERVAL`）只查 `TOKEN_FACTORY`。冷錢包 bond 沒有簽名和交易，不排除的話會被當成 `AWAITING_MINTING`。
  - `DEPLOYED` 加上 `issuanceStatus` 在 `APPROVED` 之後的冷錢包 bond。
- 數位化費用 cron 只處理 `TOKEN_FACTORY`。冷錢包 bond 何時結算費用在 M5 決定。

### 建立 bond

- `createBondAsset` 加 `decimals`、`tokenIdentifier`、`termsName`、`termsFileId`、`onChainInformation`、`isin`、`recordDate`。`numberOfOwnershipShares` 改成選填，只有 TokenFactory bond 需要。
- 冷錢包 bond 提交時就檢查部署欄位，規則同 Aegis mock server：
  - name ≤ 100、symbol ≤ 20 且只能有英數字和 `._-`、`tokenId` ≤ 100、`termsName` ≤ 200、`information` ≤ 2000；
  - decimals 是 0–18 的整數；條款 PDF 必填；
  - ISIN 選填，有填就檢查 ISO 6166 檢查碼。
- 冷錢包 bond 不建立任何 `AssetSignature`（不論公司資產類別綁了哪些第三方），也不設 escrow 收款地址與 ERC20 持份。
- 條款 PDF 也加進 bond 的文件（`ENCRYPTED`，不公開）；M5 上傳到冷錢包後才取得 `termsDocumentId`。
- 新 bond 從 `REVIEWING` 開始，寫一筆 `SUBMITTED` log。

### admin 雙人覆核（`ReviewAssetService.reviewVaultBond`）

- 冷錢包 bond 的 `reviewAsset` 不需要 `signature`。
- 第一位 admin 核准只記錄在 `BondReviewApprovals`，bond 仍在 `REVIEWING`。
- 第二位、不同的 admin 核准才通過：寫既有的 admin 審核紀錄，轉到 `AWAITING_CUSTOMER_CONFIRMATION`，寄原本的核准信。所以既有的狀態推導與 email 不用改。
- 任何 admin 都可以在審核中拒絕，第一位核准之後也可以。
- 同一位 admin 不能核准兩次。整個過程鎖住 bond 那一列：兩位 admin 同時核准時一定一個是第一位、一個通過；已決定之後的審核會被拒絕。
- TokenFactory 資產照舊要 `signature`（改成在 resolver 檢查）。

### 發行方確認

- `confirmAsset` 對冷錢包 bond 在同一個交易內轉到 `APPROVED` 或 `CANCELLED_BY_CUSTOMER`（鎖住 bond，第二次決定會被拒絕）。
- 數位化費用的鎖定與確認流程不變，但**冷錢包 bond 的預估 gas 改成 0**：DigiQuick 不送 TokenFactory 鑄幣交易，部署由冷錢包用發行方錢包執行。`lock` 在 gas 為 0 時不查 gas 價格和 ETH 匯率。這點請 review 時確認。

### GraphQL

- `BondAsset` 加 `issuanceChannel`、`issuanceStatus`、`tokenSymbol`、部署欄位、`isin`、`recordDate`、`reviewApprovals`、`issuanceStatusLogs`。
- `api.graphql` 只加這次的型別與欄位，內容與產生的 schema 逐段比對一致。

### 第三方簽核

改動說明要求「admin 不能替 bond 資產類別指派第三方」。查過後，API 與 admin 目前都沒有指派第三方的入口（`CompanyAssetTypeThirdParties` 只有讀取），所以改成在建立冷錢包 bond 時一律不建立第三方簽名。若之後要加指派入口，要記得排除 bond。

## 2. digiquick-app

- **提交 bond**（`pages/bond/new.tsx`）：
  - Token Configuration 改成 CMTAT：名稱、代號（照冷錢包規則檢查）、說明；拿掉 IPFS 圖片、持份數量、收款地址。
  - 新增欄位（`configs/bondCmtatConfigs.tsx`）：decimals、Token ID、ISIN（前端也檢查檢查碼）、記錄日、條款名稱、條款 PDF（只收 `.pdf`、10 MB 以內）、上鏈產品說明。
  - 說明文字改成冷錢包發行，不再提 Ethereum 與 Proof of Issuance NFT。
- **新增按鈕**：KYC 通過但冷錢包開戶未完成時，顯示「Custody Account Being Set Up」，不進入表單。
- **列表與詳情**：冷錢包 bond 的代號用 CMTAT 代號；`APPROVED` 之後顯示詳細的發行狀態；詳情顯示 CMTAT 欄位，不顯示 NFT、ERC20、收款地址。
- `FieldConfig` 加 `accept`（檔案類型）。
- `utils/hooks/types.ts` 用 codegen 對本機 API 重新產生。

## 3. digiquick-admin

- **bond 列表**（`components/Bond/BondTable.tsx`、`BondStatusCell.tsx`）：
  - 冷錢包 bond 審核中顯示「REVIEW」和「n/2 approvals」，按下去是雙人覆核視窗（不用 MetaMask）。視窗會列出已核准的 admin；自己核准過時核准按鈕停用。
  - 其他狀態顯示詳細的發行狀態，不顯示 mint、ERC20、持有期間、代發行方簽名等按鈕。
  - 代號用 CMTAT 代號；Signature、NFT、Shares 欄顯示 N/A。
  - 既有 TokenFactory bond 照舊。
- **bond 詳情**：冷錢包 bond 顯示發行狀態、管道、CMTAT 欄位、雙人覆核紀錄、狀態歷程；不顯示 IPFS metadata、NFT、ERC20、收款地址。
- `utils/hooks/types.ts` 用 codegen 重新產生；`BondAssetFragment` 加新欄位。

## 4. 驗證

| 項目 | 結果 |
| --- | --- |
| api `yarn test` | 143 tests 全過；新增狀態機、狀態對應、CMTAT 欄位與 ISIN、`CreateBondInput` 轉換的單元測試 |
| bond 整合測試（Postgres，`core/asset/test`） | 11 個全過：新 bond 的狀態與 log、兩位 admin 才能通過、同一位不能核准兩次、兩位同時核准、同一位同時核准兩次、第一位核准後拒絕、發行方確認／取消與重複決定、狀態篩選（冷錢包 bond 不會出現在 TokenFactory 狀態；故意拿掉檢查時測試會失敗）、費用不查 gas、既有 bond 不受影響 |
| M3 開戶整合測試 | 15 個全過（只申請 bond 的發行方改成開戶完成即 `FINISHED`；「只寄一次核准信」改用 bond 加基金的發行方驗證） |
| M1、M2 整合測試 | 15、8 個全過（M2 的 migration 還原測試改成一路還原到 M2，之後再加 migration 不用改） |
| `yarn build main`、`yarn build listener`、`tsc`、eslint、prettier | 通過（eslint 只有測試檔的 warning） |
| app、admin `yarn build`、`tsc`、`eslint --max-warnings 0`、prettier | 通過 |
| 端對端（本機 API + app + admin，headless Chrome） | 發行方登入 → 新增 bond：錯誤的代號、decimals、ISIN 在前端擋下；填好後上傳條款 PDF 送出，列表顯示 USDSN27「Under Review」，DB 確認是 `VAULT_CMTAT`、沒有簽名、條款在文件裡。Admin A 核准（1/2），再按一次時按鈕停用；Admin B 核准後變成待發行方確認。發行方確認：費用 gas 為 0、狀態 `APPROVED`（共用狀態 `DEPLOYED`）。admin 詳情顯示兩位核准者與三筆狀態歷程 |

端對端測試找到並修正兩個問題：

- **decimals 填 0 被 API 當成沒填**：原本用 `orNull`（`value || null`），0 會變成 null。改成只把 undefined／null 轉成 null 的 `nilToNull`，並加單元測試（舊寫法下會失敗）。
- **詳情的 decimals 0 顯示成 N/A**：列表元件把 falsy 值顯示成 N/A，改傳字串。

整合測試的執行方式（資料庫名稱必須以 `_it` 結尾）：

```bash
cd digiquick-api
BOND_IT_DATABASE_URL=postgres://<user>:<password>@127.0.0.1:5432/digiquick_bond_it yarn test core/asset/test
```

本機的 `dq-postgres` 容器多建了 `digiquick_bond_it`。

## 5. 環境變數與 migration

- 環境變數：無。
- 資料庫 migration：`1789000004000-AddBondVaultIssuance`。`Assets` 加一欄、`BondAssets` 加九欄、新增兩張表。app 啟動時自動執行；既有資料不需要手動處理（既有資產都是 `TOKEN_FACTORY`）。
- 上線順序：三個 PR 要一起合併、一起部署。
  - api 先上、app 還是舊版：舊版表單會送 `numberOfOwnershipShares` 等欄位，但缺少部署欄位，會被拒。
  - admin 還是舊版：冷錢包 bond 的 REVIEW 會要求 MetaMask 簽名，API 不需要也不檢查，但畫面會誤導。
- 上線前：M4 之前用錢包地址核准、但還沒開戶的 bond 發行方，要先在 admin 開戶，才能建立新 bond。

## 6. 待決定與後續

- [ ] 冷錢包 bond 的數位化費用：目前預估 gas 為 0、服務費照公司資產類別設定；cron 不處理冷錢包 bond。實際何時結算、要不要計入冷錢包的 CFX 成本，M5 決定。
- [ ] 部署欄位的長度與格式目前照 mock server。Aegis dev 環境可用後確認正式規則。
- [ ] 部署欄位目前只能在提交時填，審核退回後要重新提交。是否要讓發行方在 `CONTRACT_SETUP` 前修改（例如補 ISIN），M5 決定。
- [ ] 確認畫面（`AssetConfirmBtn`）的文字仍寫「tokenization fee = 即時鏈上成本 + 服務費」，冷錢包 bond 顯示 0 CFX 的成本。之後可以改成 bond 專用文字。
- [ ] 第三方指派的入口目前不存在；之後若加，要排除 bond（第 1 節）。
- [ ] 新權限項（例如 bond 覆核專用權限）沿用 `MANAGE_ASSETS`，排進 M11。
