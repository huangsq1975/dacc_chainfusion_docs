# DigiQuick bond 冷錢包 CMTAT：入金申報開發紀錄

- 日期：2026-12-07
- 依據：[入金申報開發流程](digiquick-bond-cmtat-deposit-declaration-dev-plan.md)（決定 D2–D10）、SPEC v0.10 §3.5.11（端點 20、21）、§3.7.2（`DEPOSIT_DETECTED`）
- 流程：[DigiQuick 開發流程](digiquick-development-workflow.md)
- Repo 與分支：
  - `digiquick-api`、`digiquick-admin`：`v2/feature/vault-deposit-declaration`，從 `origin/v2/develop` 開（api `9808fad`，含外部地址 #66；admin `a6d3e01`，含 #132）
  - `mockserver`：`feature/deposits`，從 `origin/main` `99a4c01` 開，與外部地址的 KYT 模擬整合（見第 5 節）。
  - `digiquick-app`：沒有改動（入金申報只有 admin 操作）
- Commit：api `4201f0e feat: cold-wallet deposit declaration (api)`、admin `0dc323a feat: cold-wallet deposits page (admin)`、mockserver `e4bcca0`
- PR：[digiquick-api#67](https://github.com/DigitalAssetClearingServiceLimited/digiquick-api/pull/67)、[digiquick-admin#133](https://github.com/DigitalAssetClearingServiceLimited/digiquick-admin/pull/133)（base `v2/develop`）、[mockserver#3](https://github.com/huangsq1975/mockserver/pull/3)（base `main`），說明互相連結
- 狀態：API 與管理後台已合併到 `v2/develop`，合併提交分別為 `7833dae`、`bc72088`。兩輪審核的修正均已複測通過（第 6、7 節）。Aegis Dev 實機聯測待執行。

## 0. 決定

使用者選擇：D2–D10 照開發流程全部採用；D5 做「餘額顯示＋選填門檻通知」（listener `VAULT_GAS_LOW_WATER`）；三個 repo 各自從 `v2/develop`（mockserver 從 `main`）開分支，互相獨立。

實作跟開發流程不同的地方：

| 項目 | 開發流程寫 | 實作 | 為什麼 |
| --- | --- | --- | --- |
| migration 編號 | `1789000014000` | `1789000015000-AddVaultDeposits` | `14000` 已經是外部地址的 `AddExternalAddresses` |
| 欄位 `intentId` | `intentId` | `businessIntentId`（唯一） | 跟其他模組（外部地址、onboarding）同名 |
| 加欄位 | 沒提 | `reason`（為什麼要 admin 決定或申報沒過）；`VaultWallets.gasLowSince` | 頁面要顯示原因；低水位通知「每次跌破只通知一次」要記狀態 |
| `vaultDeposits` 參數 | `status` | `statuses: [VaultDepositStatus!]` | 跟 `externalAddresses` 一樣，頁面篩選一次要多個狀態 |
| 申報請求資料 | 列表附 `VaultRequestView` | 列表只給 `businessIntentId`，頁面展開時用既有的 `vaultRequests(businessIntentId)`（`components/VaultRequests/`） | 跟外部地址頁一樣，不重複查 |
| 低於門檻標紅 | 依門檻 | 依 `gasLowSince`（listener 判斷） | 門檻是 listener 的 env，main 不知道 |

## 1. digiquick-api

### 資料（migration `1789000015000-AddVaultDeposits`）

- `VaultDeposits`：`depositId`（十進位字串，CHECK，唯一）、`vaultClientId`（FK）、`vaultWalletId`（FK，不認識的錢包為 null）、`walletId`、`network`、`assetTypeId`、`symbol`、`decimals`、`cmtatTokenId`、`amount`（冷錢包的代幣數量字串）、`fromAddress`、`txHash`、`detectedAt`、`aegisStatus`（CHECK 六種）、`status`（CHECK：`NEEDS_REVIEW`、`DECLARING`、`COMPLETED`、`REJECTED`、`QUARANTINED`、`IGNORED`）、`handling`（`AUTO`、`MANUAL`）、`attempt`、`businessIntentId`（FK，唯一）、`reason`、`reviewNote`、`decidedBy`（FK Admins）、`decidedAt`、`lastSyncedAt`、時間。索引 `status`、`vaultClientId`。
- `VaultWallets.gasLowSince`。
- `down()`：刪欄位與表。
- 依步數回退 migration 的整合測試已調整：`settlement` 多退一步；`cmtat-setup` 先退兩步再檢查 `AddCmtatRoleLayout`。

### 程式（`core/vault-deposit/`，別名 `@@vault-deposit`）

- `models/vault-deposit.ts`（純邏輯，16 個單元測試）：
  - `handlingOf`（D2）：網路原生幣（`cmtatTokenId` null、`symbol` CFX／ETH）進 ADMIN、MAKER、CUSTODIAN、CUSTODY 錢包 → `AUTO`，其他 → `MANUAL`，`manualReason` 寫原因（不認識的錢包、CMTAT 代幣、非 gas 幣、其他用途）。
  - `declarationReferenceId`：`dq-dep-<depositId>-a<attempt>`。
  - `deriveDepositStatus`：冷錢包的 `COMPLETED`／`QUARANTINED` 優先；`IGNORED` 維持；申報請求進行中或例外未結 → `DECLARING`；`KYT_FAILED`、`KYT_NOT_AVAILABLE_FOR_NETWORK` → `NEEDS_REVIEW`；`DEPOSIT_NOT_DECLARABLE` 時看 deposit 狀態（D8）；請求結束沒成功 → 依 deposit 的 `REJECTED` 判斷，否則 `NEEDS_REVIEW`。需要時要求重讀 deposit（D7）。
  - `selfHandledException`：KYT 拒絕、已被申報的 `DEPOSIT_NOT_DECLARABLE`，例外佇列由 DigiQuick 自己關（在入金頁處理）。`WALLET_LOCKED` 等其他錯誤留在例外佇列。
  - `isBelow`：用最小單位 bigint 比較門檻。
- `VaultRequests.declareDeposit(clientId, {referenceId, depositId})`（`core/vault/models/vault-request-spec.ts`）：`operationType` `CRYPTO_DEPOSIT`、`queueKey` null。
- `VaultWebhookService.setDepositEventHandler`：沒有 request 的事件裡，`eventType = DEPOSIT_DETECTED` 交給入金模組，其他照舊交給 M9。都在 webhook 的交易裡。
- `VaultDepositService`：
  - `record(view, readAt)`：新的一筆依 D2 建立；`AUTO` 且 `PENDING_DECLARATION` 為 `DECLARING`（下一次 sync 送申報），其他依冷錢包狀態推出初始狀態，`NEEDS_REVIEW` 通知 admin。已存在的紀錄只套用較新的查詢結果，webhook 傳入 `null`，保留已存的狀態。
  - `declare(id, adminId, note)`、`ignore(id, adminId, reason)`（D3）：只有 `NEEDS_REVIEW`、`REJECTED` 可以；CMTAT 代幣不能申報；備註、原因必填，最多 500 字。每次申報 `attempt + 1`，建新的意圖與 referenceId（D4）。
  - `syncDeposit(id)`：需要時重讀 deposit（端點 20）、關自己處理的例外、`AUTO` 還沒送的送申報、存狀態；變成 `NEEDS_REVIEW` 通知 `DEPOSIT_NEEDS_REVIEW`，變成 `REJECTED`／`QUARANTINED` 通知 `DEPOSIT_REJECTED`。由 `vault.request-changed`（`CRYPTO_DEPOSIT`）、`vault.intent-changed`（`VAULT_DEPOSIT`）、webhook、cron 觸發；用列鎖串行。
  - `TECHNICAL_RETRY`、`KYT_UNAVAILABLE`（至少 5 分鐘）由 M1 自動重送，入金模組不用管。
  - `pollDue`（D6）：每 15 分鐘一輪，每輪列出所有 `COMPLETED` client 的 `PENDING_DECLARATION`、`REJECTED` 入金（每次 cron 50 個 client，每個狀態最多 5 頁），補記漏掉的事件。
  - `gasBalances`：發行方 ADMIN、MAKER、CUSTODIAN 錢包的原生幣 `confirmedAmount`（`GET …/wallets/{id}`），快取 1 分鐘。`checkGasLowWater(threshold)`：跌破時記 `gasLowSince` 並通知 `VAULT_GAS_LOW`（每次跌破一次），回到門檻以上清掉。
- `VaultDepositCron`（listener，跟其他冷錢包 cron 一樣只在冷錢包設定存在時註冊，用 `VAULT_RECONCILE_CRON_TIME`）：重新套用 `DECLARING`（安全網）→ `pollDue` → 有設 `VAULT_GAS_LOW_WATER` 時每 15 分鐘檢查 gas。
- `VaultDepositModule` 在 main 與 listener 都載入；`VaultDepositApiModule`（resolver）只在 main。

### 通知（M11）

`DEPOSIT_NEEDS_REVIEW`、`DEPOSIT_REJECTED`（標題依 `QUARANTINED` 不同）、`VAULT_GAS_LOW`，收件都是 admin。`dedupeKey` 的部分：入金 `[depositId, attempt, status]`，gas `[walletId, 跌破時間]`。

### GraphQL（`api.graphql` 只加這次的型別）

| | 權限 |
| --- | --- |
| `vaultDeposits(statuses, companyId): [VaultDeposit!]!`（最新 200 筆） | `VIEW_WALLETS` |
| `vaultGasBalances: [VaultGasBalance!]!` | `VIEW_WALLETS` |
| `declareVaultDeposit(id, note): VaultDeposit!` | `SUBMIT_VAULT_REQUESTS` |
| `ignoreVaultDeposit(id, reason): VaultDeposit!` | `SUBMIT_VAULT_REQUESTS` |

### 新的 env

- listener `VAULT_GAS_LOW_WATER`（選填，單位 CFX，例如 `5`）。沒設就不檢查，頁面仍顯示餘額。

## 2. digiquick-admin

- 新頁 `pages/vaultDeposits`，側邊欄 ASSET 下的「Cold-Wallet Deposits」。
- 上方 `GasBalanceTable`：公司、錢包用途、可用數量、跌破時間（有 `gasLowSince` 標紅）。
- `VaultDepositList`：狀態篩選預設「Needs attention」，包含 `NEEDS_REVIEW`、`REJECTED`、`QUARANTINED`。每筆顯示數量、公司、錢包用途、狀態、自動／人工、偵測時間、來源、txHash、原因、決定者與備註。展開冷錢包請求沿用 `components/VaultRequests/`。有 `SUBMIT_VAULT_REQUESTS` 才可申報、重新申報或標記不申報。CMTAT 代幣入金只能標記為不申報。
- `utils/hooks/types.ts` 用 codegen 產生（只有新增）。

## 3. mockserver

- `src/routes/deposits.js`：端點 20（列表：`status`、`walletId`、`limit`、`cursor`；單筆）、端點 21（404 不佔 referenceId；`DEPOSIT_NOT_DECLARABLE` 帶 `details.status`；`whitelistedWalletId` 的各種 `details.reason`；KYT；`WALLET_LOCKED`）。
- 審核沿用引擎：`COMPLETED` 時入帳（原生幣加到錢包 `confirmedAmount`，代幣加持有人餘額），deposit 變 `COMPLETED`；被拒時 deposit 變 `REJECTED`，帶 `quarantine` 時 `QUARANTINED` 且錢包 `LOCKED`。
- referenceId 新標記 `mock-quarantine`；`POST /mock/requests/:ref/reject` 可帶 `{ quarantine: true }`。
- `POST /mock/deposits`（不驗簽）：同 client 錢包互轉直接 `COMPLETED`、不發事件；其他 `PENDING_DECLARATION` 並發 `DEPOSIT_DETECTED`。
- 錢包的 `assets` 最前面加原生幣（`onChainAmount`、`confirmedAmount`）。
- README 對照表、標記、端點已補；`npm test` 17 通過。

## 4. 測試

- 單元：`core/vault-deposit/models/vault-deposit.spec.ts`（18）、`services/vault-deposit-service.spec.ts`（1，單一錢包連線失敗）、通知清單。
- 整合 `core/vault-deposit/test/vault-deposit.integration.spec.ts`（9 個）：webhook 與列表同時記錄同一筆只有一列、一則通知；重新申報前開始、較晚返回的查詢不套用（D4、D7）；gas 自動申報與低水位通知只發一次（D2、D5）、人工申報與不申報（D3）、被拒後例外自動關閉並重新申報 `-a2`（D4）、KYT 拒絕交給 admin 且例外自動關閉（D8）、隔離後不能再申報（D4）、明細查詢 503 時維持 `DECLARING`，恢復後才 `COMPLETED`（D7）、事件漏掉時靠列表補記（D6）。

  ```bash
  VAULT_DEPOSIT_IT_DATABASE_URL=postgres://…/digiquick_dep_it VAULT_IT_MOCKSERVER_DIR=../mockserver yarn test core/vault-deposit/test
  ```

- **jest 要用 Node 18 以上執行整合測試**：測試用 `process.execPath` 啟動 mockserver，mockserver 需要 Node 18（全域 `fetch`）。用 Node 16 跑時 mock 送不出 webhook，幾乎所有案例都會逾時。
- 2026-12-07 本機（Node 18、臨時 Postgres 13）結果：入金 7 通過；`settlement`、`cmtat-setup` 通過（migration 回退步數的調整沒問題）；外部地址用 mockserver#2 的分支 9 通過（用沒有 #2 的 `feature/deposits` 時，200 字名稱與之後一個案例會失敗，屬預期）；mockserver#2 與 #3 合併後 `npm test` 18 通過、入金整合測試 7 通過。
- 主幹合併前複測：整合 #2 與 #3 並修正入金列表游標後，mockserver 的 20 項測試全數通過。已合併的 DigiQuick API 搭配同一版 mockserver 跑了 40 項 PostgreSQL 整合測試，涵蓋入金申報、外部地址與冷錢包 API 請求，全部通過。

## 5. 待辦與注意

- [mockserver #3](https://github.com/huangsq1975/mockserver/pull/3) 整合 [#2 的 KYT 保留機制](https://github.com/huangsq1975/mockserver/pull/2)，保留兩組狀態欄位與測試。入金列表依 SPEC v0.10 §3.5.11 使用十進位 `depositId` 作為游標。
- SPEC 沒說 `DEPOSIT_DETECTED` 之外 deposit 狀態變化會不會有事件，所以 DigiQuick 以申報請求的結果加重讀 deposit 為準（D7），列表補查只看 `PENDING_DECLARATION`、`REJECTED`。
- 第一次看到就已經是 `UNDER_REVIEW` 的入金（別人申報的）會一直是 `DECLARING`，cron 每次重讀一次，直到冷錢包有最終狀態。

## 6. 第一次審核的修正

| 問題 | 原因 | 修正 |
| --- | --- | --- |
| 申報被拒或隔離後仍顯示「申報中」，無法重新申報 | Aegis 拒絕時 M1 會在申報請求開例外；`deriveDepositStatus` 在例外未關時一律算 `DECLARING`，所以不重讀 deposit，也不會變 `REJECTED`／`QUARANTINED` | 新增 `isAegisRejection`（`REJECTED` 且不是 `TECHNICAL_RETRY`）：視為申報結束、重讀 deposit 決定 `REJECTED` 或 `QUARANTINED`；`selfHandledException` 一併由 DigiQuick 關閉這個例外（在入金頁處理）。`TECHNICAL_RETRY` 照舊由 M1 重送 |
| 明細查詢暫時失敗（503）時提前標 `COMPLETED` | 申報請求完成就算入帳，沒有確認重讀成功；該筆離開 `DECLARING`，cron 不再補查 | 需要重讀的結果（`needsRefresh`）在重讀失敗時不套用，狀態維持（`DECLARING` 由 listener 再同步）；請求結束後的各種結果都要求重讀 |
| 單一錢包連線失敗中斷整個 gas 查詢 | `client.get` 連線錯誤會 throw | 新增 `read()`：連線錯誤、逾時當成 `httpStatus 0`，該錢包顯示「Could not read」；明細重讀、列表補查也改用它 |

admin：預設篩選改為「Needs attention」（`NEEDS_REVIEW`、`REJECTED`、`QUARANTINED`），隔離的入金不用切換篩選就看得到。

## 7. 第二次審核的修正（並行）

| 問題 | 原因 | 修正 |
| --- | --- | --- |
| webhook 與排程同時記錄同一筆入金時撞唯一鍵 | `record` 先查再插入；兩個交易都查不到，後插入的撞 `UQ_VaultDeposits_depositId` | `VaultDepositRepo.insertIfAbsent`（`INSERT … ON CONFLICT DO NOTHING RETURNING id`）。沒插入的一方等對方提交後鎖定那一列，照「已存在」處理（只套用較新的查詢結果、不重複通知） |
| 舊查詢結果覆蓋重新申報後的 Aegis 狀態 | 查 deposit 在列鎖外，較早開始、較晚返回的查詢（第一次申報的 `REJECTED`）覆蓋了第二次申報後的 `COMPLETED` | 查詢結果單調套用：`lastSyncedAt` 改為「已套用查詢的開始時間」，只套用開始時間比它晚的（`isNewerRead`）；開始新申報時把 `lastSyncedAt` 設為當下，之前開始的查詢一律作廢。明細重讀與列表補查都適用；webhook 的快照不覆蓋。被作廢時狀態不變（`DECLARING` 由 listener 再同步） |

兩個新整合測試在修正前的程式（`35b36ac`）上分別重現唯一鍵錯誤與 `aegisStatus` 被寫回 `REJECTED`，修正後通過。沒有 migration 變更（`lastSyncedAt` 只改用途）。時間用各程序的時鐘；main 與 listener 都可能查，兩台時鐘差距大於查詢間隔時仍可能有誤差。
