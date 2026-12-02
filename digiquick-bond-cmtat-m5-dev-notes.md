# DigiQuick bond 冷錢包 CMTAT：M5 建立 CMTAT 合約開發紀錄

- 日期：2026-12-02
- 依據：[開發功能與工時估算](digiquick-bond-cmtat-dev-estimate.html) 的 M5、[整體改動說明](digiquick-bond-cmtat-vault-changes.md) 第 6、7.2、7.4、8 節、[串接指南 v0.7](digiquick-integration-guide-v0.7.md) 第 7.3、7.6、8 節
- 流程：[DigiQuick 開發流程](digiquick-development-workflow.md)
- Repo：`digiquick-api`、`digiquick-admin`（`digiquick-app` 不用改：發行方列表已會顯示 `CONTRACT_SETUP` 的「Setting Up Contract」）
- 分支：兩個 repo 都是 `v2/feature/m5-cmtat-contract-setup`（從 `origin/v2/develop` 開；api 基準 `2a6bc74`、admin 基準 `fe3c009`，已含 M0–M4）
- Commit：api `f00f967 feat: CMTAT contract setup of cold-wallet bonds (M5)`、`0026a5c fix: start the CMTAT setup of bonds confirmed before M5`；admin `0c36f00 feat: CMTAT contract setup panel for cold-wallet bonds (M5)`、`2e2856c fix: REFRESH reloads the setup status too; start setup of pre-M5 bonds`（第一輪 review 修正）；第二輪 review 修正 api `56ac2fc`、admin `48b52e7`（見第 6 節）
- PR：[digiquick-api#57](https://github.com/DigitalAssetClearingServiceLimited/digiquick-api/pull/57)、[digiquick-admin#125](https://github.com/DigitalAssetClearingServiceLimited/digiquick-admin/pull/125)，base 都是 `v2/develop`，說明互相連結
- 狀態：第一、二輪 review 共四個問題已修正（第 6 節），PR 說明已更新；等待重新檢查與合併（兩個 PR 要一起合併）

M5 估算 8 人天（後端 5、admin 3）：

| 項目 | 估算 | 結果 |
| --- | --- | --- |
| 合約建立流程（條款上傳、部署、`GRANT_ROLE` × 6、查詢確認角色、`CmtatToken`） | 4 | 完成 |
| admin「CMTAT 發行」面板 | admin 3 | 完成 |
| 單元測試（部署與角色指派的成功、409、被拒路徑） | 1 | 完成，另加 9 個整合測試 |

## 0. 本次決定（2026-12-02，使用者確認）

M4 紀錄第 6 節留給 M5 的事，以及開發時遇到的兩個問題：

| 問題 | 決定 |
| --- | --- |
| 什麼時候開始建立合約 | 發行方確認後**自動開始**：同一個交易內 bond 從 `APPROVED` 進到 `CONTRACT_SETUP`，commit 後上傳條款。admin 只處理例外 |
| `CONTRACT_SETUP` 前能不能改部署欄位 | **不能**，維持 M4：送審內容就是部署內容，要改就退回重送 |
| 冷錢包 bond 的數位化費用 | **維持現狀**：確認時鎖定服務費，gas 為 0；冷錢包的 CFX 成本不計入 DigiQuick |
| 條款上傳的 `isPublic` | **`false`**（跟 DigiQuick 的 `ENCRYPTED` 一致）。指南沒有說明語意，列為待向 Aegis 確認（第 6 節），改的話只動常數 `TERMS_IS_PUBLIC` |

## 1. digiquick-api

### 資料（migration `1789000006000-AddCmtatTokens`）

新表 `CmtatTokens`，每檔冷錢包 bond 一列，發行方確認時建立：

| 欄位 | 說明 |
| --- | --- |
| `assetId`（唯一，FK `BondAssets`）、`vaultClientId`（FK `VaultClients`） | bond 與發行方的冷錢包客戶 |
| `status`（CHECK） | `TERMS_PENDING`、`DEPLOYING`、`GRANTING_ROLES`、`VERIFYING`、`READY`、`FAILED` |
| `attempt` | 第幾次；admin 重新開始時 +1，referenceId 跟著換 |
| `termsDocumentId`、`termsUploadAttempts`、`termsNextAttemptAt`、`termsLockedUntil` | 條款上傳（同時寫進 M4 的 `BondAssets.termsDocumentId`） |
| `businessIntentId` | 這次的意圖（部署 + 六筆角色指派） |
| `cmtatTokenId`（唯一）、`contractAddress`、`deployTxHash` | 部署結果 |
| `roles`（jsonb） | 最後一次在鏈上查到的六個角色：角色、應授權的錢包、實際持有的錢包與地址、是否在鏈上生效 |
| `verifiedAt`、`lastError`（jsonb：步驟、代碼、訊息、時間）、`restartedBy` | |

新模組 `core/cmtat/`（別名 `@@cmtat/*`，tsconfig 與 jest 都已加）：

```
core/cmtat/
  models/        cmtat-setup.ts：狀態、referenceId、請求 body、條款上傳結果分流、角色檢查（純邏輯）
  repositories/  CmtatTokenRepo
  services/      cmtat-setup-service（共用）、cmtat-terms-uploader（只在 main）、cron-cmtat-setup-sync（listener）、loader
  dto/、resolvers/  admin GraphQL
  cmtat.module.ts      main、listener 共用
  cmtat-api.module.ts  main：條款上傳與 GraphQL
```

### 流程（改動說明第 7.2 節）

1. **開始**：`confirmAsset` 對冷錢包 bond 在同一個交易內 `AWAITING_CUSTOMER_CONFIRMATION → APPROVED`（發行方）→ `CONTRACT_SETUP`（`SYSTEM`，event `CONTRACT_SETUP_STARTED`），並建立 `CmtatTokens`（`TERMS_PENDING`）。發行方必須已開戶完成（建立冷錢包 bond 時 M3、M4 已檢查）。
2. **上傳條款（⑦）**：只在 **main** 做，因為條款 PDF 在 main 的本機磁碟，listener 讀不到。commit 後（`AssetConfirmedEvent`）馬上上傳，之後每分鐘找到期的重試。上傳前重新檢查檔案（存在、≤ 10,000,000 bytes、`%PDF` 檔頭）。
   - 這個 API 沒有 referenceId，不冪等：上傳前用 `UPDATE … RETURNING` 認領 2 分鐘，避免兩個 main 同時上傳。回應遺失時可能在 Aegis 多一份沒用到的條款文件，不影響結果。
   - 429、5xx、401、Aegis 標 `retryable` 的錯誤、連不上：退避重試（M1 的 `retryDelayMs`，有 `Retry-After` 就照它），10 次後停止。其他 4xx 或檔案有問題：直接停止（`FAILED`）。
3. **部署（⑧）**：上傳成功後在同一個交易內建立意圖（`CMTAT_CONTRACT_SETUP`，subject `BOND`，未 sealed）與部署請求，九個欄位照第 7.2 節，`walletId` 用發行方 admin 錢包。referenceId `dq-cmtat-<id>-a<attempt>-deploy`。
4. **角色（⑨）**：部署 `COMPLETED` 後存 `cmtatTokenId`、合約地址、txHash，加上六筆 `GRANT_ROLE` 並 seal：maker 授 `MINTER`、`BURNER`、`ALLOWLIST`，custodian 授 `PAUSER`、`ENFORCER`、`ERC20ENFORCER`。referenceId `dq-cmtat-<id>-a<attempt>-grant-<role>`。六筆的 queueKey 都是 `cmtat-roles:{cmtatTokenId}`，M1 的排隊會一筆有結果才送下一筆；撞到 `409 REQUEST_IN_PROGRESS` 用同一個 referenceId 稍後重送。
5. **確認（⑩）**：意圖 `COMPLETED` → `VERIFYING`，`GET …/cmtat/tokens/{id}` 確認六個角色都由**預期的錢包**持有且 `onChainGranted` → `READY`。查詢失敗或還有角色沒生效時留在 `VERIFYING`、記 `lastError`，cron 再查。
6. **bond 狀態**：`READY` 之後 bond 仍是 `CONTRACT_SETUP`。進入 `OPEN_FOR_SUBSCRIPTION` 還要「到達認購開始日」（第 6 節），認購期間在 M6 才有，由 M6 依 `CmtatTokens.status = READY` 推進。

結果從 M1 的 `vault.request-changed`、`vault.intent-changed` 事件進來，`syncIntent` 先鎖 `CmtatTokens` 那一列再從資料庫重算，事件的先後與重複不影響結果。**main 和 listener 都載入 `CmtatModule`**；listener 新增 cron「Sync CMTAT Contract Setup」（跟對帳 cron 同一個時間設定，只在冷錢包設定存在時註冊），補處理漏掉的事件、重查 `VERIFYING`。

### 被拒與失敗

- 部署或角色指派被 Aegis 拒絕、失敗：照 M1 進例外佇列。admin 換 referenceId 重送後流程繼續（不用重新開始）。
- admin 關閉例外 → 意圖 `FAILED` → 設定 `FAILED`（`lastError` 記步驟與哪一筆請求）。
- **重新開始**（`restartCmtatContractSetup(assetId)`，權限 `MANAGE_ASSETS`）：只限 `FAILED`；這次的請求還在 Aegis 或有開著的例外時拒絕（先重送或關閉）。只補缺的部分：
  - 沒有條款文件 ID → 回到 `TERMS_PENDING` 重新上傳（不換 attempt：上傳沒有 referenceId）；
  - 沒有部署 → `attempt + 1`，用已上傳的條款重新部署；
  - 已部署 → 先查代幣，只對鏈上還沒生效的角色送 `GRANT_ROLE`（`attempt + 1`）；全部都已生效就直接確認。

### GraphQL

- `BondAsset.cmtatSetup: CmtatSetup`：只給 admin（`VIEW_ASSETS`），其他人與 TokenFactory bond 拿到 null。內容：狀態、attempt、條款文件 ID 與上傳次數、`businessIntentId`（用 M1 的 `vaultRequests(businessIntentId)` 查請求）、`cmtatTokenId`、合約地址、txHash、六個角色、`verifiedAt`、`lastError*`。
- `restartCmtatContractSetup(assetId: ID!): CmtatSetup!`，權限 `MANAGE_ASSETS`：只限 `FAILED` 的設定。
- `startCmtatContractSetup(assetId: ID!): CmtatSetup!`，權限 `MANAGE_ASSETS`（第二輪 review 新增）：M5 之前確認的 bond 立刻開始；已經有設定時直接回傳。
- `api.graphql`：只加這次的型別、欄位和 mutation，內容是從實際產生的 schema 複製（M1–M4 同樣做法）。

### 其他

- 沒有新的環境變數。冷錢包沒設定時仍會建立 `CmtatTokens`，但不上傳、不送出（M1 的行為）；設定好之後 main 的計時器與 listener 的 cron 會接手。
- M4 的 bond 整合測試：確認後的狀態改成 `CONTRACT_SETUP`，log 多一筆 `CONTRACT_SETUP_STARTED`；合約建立在那裡用 stub，真的流程在 `core/cmtat/test`。
- 上一輪的檔案歸屬整合測試（`file-ownership`）的 migration 還原改成「一路還原到 `RecordEveryFileUploader`」，之後再加 migration 不用改。

## 2. digiquick-admin

- **bond 列表的狀態欄**：冷錢包 bond 確認之後，在發行狀態下面顯示合約建立的狀態（Uploading terms／Deploying／Granting roles／Checking roles／Contract ready／Setup failed）和「CMTAT」按鈕。
- **CMTAT Contract Setup 視窗**（`components/Bond/CmtatSetupBtn.tsx`）：
  1. 條款：名稱、冷錢包文件 ID、上傳次數與下次重試時間；
  2. 部署：CMTAT token ID、合約地址、txHash；
  3. 六個角色：應授權的錢包（maker／custodian）、地址、是否在鏈上生效、確認時間；
  - 這次的請求（referenceId、Aegis 審核關卡、被拒原因），可以「RESEND (NEW REFERENCE)」、「RETRY」、「CLOSE WITHOUT RESENDING」；
  - 最後的錯誤（步驟、代碼、訊息）；`FAILED` 時「RESTART SETUP」（有開著的例外時停用並提示先處理）。
- **共用元件**：M3 開戶視窗的請求清單與例外動作搬到 `components/VaultRequests/VaultRequestList.tsx`（加 `useIntentRequests`），開戶視窗改用它，行為不變。
- hooks：`useRestartCmtatContractSetup`；`BondAssetFragment` 加 `cmtatSetup`。
- `utils/hooks/types.ts` 用 codegen 對本機 API 重新產生（再跑 prettier），差異只有 M5 的型別。
- bond 詳情（`BondDetailBtn`）不變：合約資訊在 CMTAT 視窗。

## 3. 驗證

| 項目 | 結果 |
| --- | --- |
| api `yarn test` | 179 tests 全過；新增 15 個單元測試：referenceId、部署九個欄位（USDSN27 範例）、六個角色與錢包、條款上傳結果分流（201、429、5xx、401、retryable、連不上、次數用完、413／400／403／404）、意圖到設定狀態、鏈上角色檢查（錢包不對、還沒生效、缺角色） |
| 合約建立整合測試（真的 Postgres + mock server，`core/cmtat/test`） | 9 個情境全過（第一輪 review 後 11 個，見第 6 節）：確認後自動完成（條款 → 部署 → 六個角色依序 → 確認 `READY`；檢查送給 Aegis 的 body、條款 `isPublic: false` 與檔案 hash、代幣用的條款 ID、送出順序）；角色指派撞到 409（`MOCK_ROLE_LOCK_MS`）用同一個 referenceId 重送；條款上傳暫時失敗後重試；條款檔案不見 → `FAILED` → 補回檔案後重新開始；角色被拒 → 例外佇列換 referenceId 重送 → `READY`；角色被拒並關閉 → `FAILED` → 重新開始只補那一個角色；部署被拒並關閉 → 重新開始用同一份條款重新部署；漏掉事件時 cron 推進到 `READY`；同一檔 bond 不能確認兩次 |
| M1、M3、M4、M2 整合測試 | 15、15、14、35 個全過（M4 改了確認後狀態的測試，見第 1 節） |
| 本機啟動 main（Node 16） | `restartCmtatContractSetup`：有 `MANAGE_ASSETS` 的 admin 到達服務（回「沒有合約設定」），只有 `VIEW_ASSETS` 的 admin 與 customer 都是 Permission error；`assets` 查 `cmtatSetup` 正常 |
| `yarn build main`、`yarn build listener`、`tsc --noEmit`、eslint | 通過（eslint 只有整合測試的 non-null assertion warning，跟 M1、M3 一樣） |
| admin `yarn lint`、`yarn build`、`eslint --max-warnings 0`、prettier | 通過（`yarn lint` 只有既有的 `lib/format.ts` warning；改動的檔案 0 warning） |
| admin 畫面 | 沒有在瀏覽器實際操作（M3、M4 有做 headless Chrome 端對端，這次沒做）；面板的資料來源已用本機 API 驗證 |

整合測試的執行方式（資料庫名稱必須以 `_it` 結尾；mock server 用 `fetch`，要用 Node 18 以上執行 jest）：

```bash
cd digiquick-api
CMTAT_IT_DATABASE_URL=postgres://<user>:<password>@127.0.0.1:5432/digiquick_cmtat_it \
VAULT_IT_MOCKSERVER_DIR=../mockserver \
yarn test core/cmtat/test
```

測試用的暫存資料庫跑完都已刪除，沒有動到本機的 `digiquick`。

開發時找到並修正的問題：TypeORM 的 Postgres driver 對 `UPDATE … RETURNING` 回傳 `[rows, 影響筆數]`，第一版的條款上傳認領一律被判成「別人認領了」，上傳次數加了卻沒有上傳。改成讀 `result[0]`（跟 M1 的 `claimNextReady` 一樣），整合測試涵蓋。

## 4. 上線

- 資料庫 migration：`1789000006000-AddCmtatTokens`，新增一張表，啟動時自動執行，不需要手動處理。
- 沒有新的環境變數。
- api 與 admin 兩個 PR 要一起合併、一起部署。api 先上、admin 還是舊版時，合約建立照常進行，只是 admin 看不到面板、不能重新開始。
- M4 上線後、M5 上線前已確認（`APPROVED`、沒有 `CmtatTokens`）的冷錢包 bond：listener cron 會在一分鐘內自動補建合約設定（第 6 節），admin 也可以在列表按「START CMTAT SETUP」（`startCmtatContractSetup`）立刻開始。不需要手動處理。

## 5. 待決定與後續

- [ ] **向 Aegis 確認**條款上傳的 `isPublic` 代表什麼（條款連結是否公開、是否影響鏈上 terms 的 uri）。目前填 `false`。
- [ ] **向 Aegis 確認**正式環境的條款上傳限制與錯誤碼（目前照 mock：≤ 10,000,000 bytes、`%PDF`、413 `PAYLOAD_TOO_LARGE`）。
- [ ] M6：認購開始日到達且 `CmtatTokens.status = READY` 時推進 `OPEN_FOR_SUBSCRIPTION`。
- [ ] 發行方 APP 目前只看得到「Setting Up Contract」，看不到合約地址。之後要給發行方看時，`cmtatSetup` 的權限要放寬。
- [ ] 新權限項（例如 CMTAT 發行專用權限）沿用 `VIEW_ASSETS`／`MANAGE_ASSETS`，排進 M11。

## 6. Review 修正

### 第一輪（2026-12-02）

reviewer 審查 api `f00f967`、admin `0c36f00`，在本機 PostgreSQL 重現兩個問題，暫緩合併。修正在 api `0026a5c`、admin `2e2856c`，兩個 PR 說明已更新。

| 問題 | 原因 | 修正 |
| --- | --- | --- |
| 高：M4 已確認的 bond 無法進入 M5 合約建立。升級後 bond 停在 `APPROVED`、沒有 `CmtatTokens`；cron 不補建，admin 的重新開始也拒絕（「沒有合約設定」） | 合約設定只在確認的交易內建立；M5 上線前確認的 bond 錯過了這一步，cron 只處理已有設定的 bond | `CmtatSetupService.startMissing()`：找出冷錢包、`APPROVED`、沒有設定的 bond，跟確認時一樣先鎖 bond 再鎖冷錢包客戶，`APPROVED → CONTRACT_SETUP`（event `CONTRACT_SETUP_STARTED`，note 註明是 M5 之前確認的）並建立設定，之後照正常流程。listener cron 每輪先跑這一步；`restartCmtatContractSetup` 對沒有設定的 `APPROVED` bond 改成立刻開始（actor 記 admin、`restartedBy`），並馬上觸發條款上傳。用程式而不是 migration，兩次部署之間確認的 bond 也涵蓋。admin 列表對這種 bond 顯示「START CMTAT SETUP」 |
| 中：admin 面板的 REFRESH 只更新請求清單，合約狀態與角色仍是舊資料（請求已 `COMPLETED`，面板仍顯示 `GRANTING_ROLES`） | 面板的合約狀態來自 bond 列表（`assets` 查詢），REFRESH 只 refetch 請求 | 共用的 `VaultRequestList` 的 REFRESH 改成同時 refetch 請求與呼叫端傳入的查詢（CMTAT 面板：`assets`；開戶視窗：公司查詢，同樣的問題一起修） |

回歸測試：

- 新增 2 個整合測試：M4 方式確認的 bond 由 cron 補建並完成到 `READY`（發行方取消的 bond 不受影響、第二輪不重複建立）；admin 重新開始立刻開始（不是 `APPROVED` 的 bond 仍拒絕）。把 `startMissing` 從 cron 與重新開始拿掉時兩個都失敗（`Received: "APPROVED"`），修正後通過。
- REFRESH：用 admin 的 `@apollo/client` 建立快取重現（`assets` 第一次回 `GRANTING_ROLES`、之後回 `READY`）：舊做法 refresh 後請求 `COMPLETED`、面板 `GRANTING_ROLES`；新做法面板 `READY`。
- 修正後：api `yarn test` 179 個、合約建立整合測試 11 個、M4 整合測試 14 個、`yarn build main`、`yarn build listener`、eslint 都通過；admin `yarn lint`、`yarn build`、改動檔案 `eslint --max-warnings 0` 通過。

### 第二輪（2026-12-02）

reviewer 重審 api `0026a5c`、admin `2e2856c`：舊 bond 補建與面板 REFRESH 已確認，另有兩個可重現的問題，暫緩合併。修正在 api `56ac2fc`、admin `48b52e7`，兩個 PR 說明已更新。

| 問題 | 原因 | 修正 |
| --- | --- | --- |
| 中：listener 補建和 admin 手動開始交錯時，admin 收到「沒有 CMTAT 設定」，資料庫其實已有 `TERMS_PENDING` 的設定 | 手動開始放在 `restart` 裡：讀不到設定 → `startMissing` 鎖住 bond 時 listener 已推到 `CONTRACT_SETUP`，回傳 0 → 報錯。另一種交錯（listener 先 commit、admin 才讀）會讀到 `TERMS_PENDING`，`restart` 又因「不是 FAILED」拒絕 | 把兩個動作分開：新增 `startCmtatContractSetup(assetId)`（`CmtatSetupService.startForBond`），冪等：已有設定（不論誰建立、什麼狀態）就直接回傳，沒有才開始；開始後若在 bond 鎖之後發現已被建立，也回傳那一筆。`restartCmtatContractSetup` 回到只處理 `FAILED`，對沒有設定的 bond 回錯並提示改用 start。admin 的「START CMTAT SETUP」改用新的 mutation |
| 中：等待上傳條款（`TERMS_PENDING`）時面板無法更新：這時還沒有請求清單，而 REFRESH 只在請求清單裡 | 第一輪把 REFRESH 修在共用的請求清單，面板本身沒有 | CMTAT 面板加上自己的 REFRESH，一直顯示：refetch bond 列表（合約狀態與角色），有請求時一起 refetch 請求；面板裡的請求清單不再顯示第二個 REFRESH（`showRefresh={false}`） |

回歸測試：

- 新增 2 個整合測試：listener 先補建、admin 再按開始 → 回傳既有的 `TERMS_PENDING` 設定（status log 仍是 `SYSTEM`），完成後再按也回傳 `READY`；listener 與 admin 同時開始 → 只有一筆設定、一筆 `CONTRACT_SETUP` 狀態紀錄、兩邊都沒有錯誤。原本的「admin 立刻開始」改用 `startForBond`，並確認 `restart` 對沒有設定的 bond 拒絕。合約建立整合測試共 13 個全過。
- 本機啟動 main：`startCmtatContractSetup` 對不是 `APPROVED` 的 bond 回清楚的錯誤，只有 `VIEW_ASSETS` 的 admin 回 Permission error。
- `api.graphql` 加 `startCmtatContractSetup`（從產生的 schema 複製）；admin 的 `utils/hooks/types.ts` 重新 codegen，差異只有這個 mutation。
- api `yarn test` 179 個、`yarn build main`、`yarn build listener`、eslint 通過；admin `yarn lint`（只有既有的 `lib/format.ts` warning）、`yarn build`、改動檔案 `eslint --max-warnings 0` 通過。
