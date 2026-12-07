# DigiQuick bond 冷錢包 CMTAT：入金申報（Aegis 補的 gas 入帳）開發流程

- 日期：2026-12-07
- 依據：[冷錢包 Open API 規格 v0.10](cold-wallet-open-api-SPEC-v0.10.md) §3.4.1、§3.5 端點 20–21、§3.5.11、§3.7.2、§3.8、§4.6、§4.13、§5 E-54～E-58、§6 Step 3；[串接指南 v0.12](digiquick-integration-guide-v0.12.md) §1.4、§7.1；M1、M3、M9、M11 開發紀錄
- 決定（使用者，2026-12-07）：**gas 由 Aegis 補**；**投資人可以提領到自己的地址，發行方不可以**（見[外部地址開發流程](digiquick-bond-cmtat-external-address-dev-plan.md)第 0 節）
- 流程：[DigiQuick 開發流程](digiquick-development-workflow.md)（第 6 節 AI 規則）
- Repo：`digiquick-api`、`digiquick-admin`、`mockserver`（`digiquick-app` 不用改）
- 開發基準：`origin/v2/develop`（api `9808fad`、admin `a6d3e01`）；mockserver `origin/main` `99a4c01`
- 狀態：D2–D10 已採用，[API #67](https://github.com/DigitalAssetClearingServiceLimited/digiquick-api/pull/67) 與 [後台 #133](https://github.com/DigitalAssetClearingServiceLimited/digiquick-admin/pull/133) 已合併到 `v2/develop`。實作差異以[開發紀錄](digiquick-bond-cmtat-deposit-declaration-dev-notes.md)為準，Aegis Dev 實機聯測待執行。

## 為什麼要做

DQ 用 API 建的冷錢包客戶（`API_ONLY`）沒有能登入冷錢包申報入金的使用者。從外部轉進錢包的 CFX 或代幣雖然鏈上已經到帳，冷錢包的入金紀錄會停在待處理，錢包的 `confirmedAmount` 不會增加，也不會成為可用餘額（指南 v0.12 §7.1）。SPEC v0.10 §3.5.11 規定由 DQ 代客戶申報，經 Aegis Supervisor 審核後入帳；**Aegis 補給發行方錢包的 gas 也一樣由 DQ 申報**。

發行方的 admin、maker、custodian 錢包要付部署、角色授權、allowlist、mint、burn 的 gas。DQ 不申報，Aegis 補的 CFX 就不能用，Step 4 的 CMTAT 操作都會 `INSUFFICIENT_GAS_FEE`。所以**這個功能要在 Step 4 聯測前完成**。

投資人提領到自己的地址時，gas 由投資人託管錢包的 CFX 付（指南 §7.6），這些 CFX 也由 Aegis 補、DQ 申報。投資人的其他操作（mint、burn、轉讓）都由發行方 maker 簽，不用投資人的 gas。

開發前，DQ 會把 `DEPOSIT_DETECTED` 存入 `VaultCallbacks`，後續由於事件沒有 `requestId` 而略過。入金申報模組已接手這類事件，mockserver 也已加入入金偵測、查詢與申報。

## 估算

7.5 人天（後端 4.5、admin 1.5、mockserver 1.5）：

| 項目 | 估算 | 內容 |
| --- | --- | --- |
| 資料、`VaultDepositService`、自動申報規則 | 1.5 | migration、狀態推導、申報意圖與結果套用 |
| webhook 與補查 | 1 | `DEPOSIT_DETECTED` 分派、listener 補查 cron、申報結果後重讀 deposit |
| 錯誤處理 | 0.5 | `DEPOSIT_NOT_DECLARABLE`、`KYT_UNAVAILABLE` 至少隔 5 分鐘、`WALLET_LOCKED` |
| GraphQL、通知 | 0.5 | admin 查詢與手動申報、不申報；3 種 admin 通知 |
| 整合測試 | 1 | Postgres + mockserver |
| admin 頁面 | 1.5 | 入金列表、操作、發行方錢包 gas 餘額 |
| mockserver | 1.5 | 入金偵測、端點 20–21、`DEPOSIT_DETECTED`、審核與隔離 |

## 1. 範圍

**做**：

- 接收 `DEPOSIT_DETECTED`，並定期用 `GET /v1/clients/{clientId}/deposits` 補查（通知可能漏，SPEC §3.7.2）。
- 發行方營運錢包（admin、maker、custodian）與投資人託管錢包收到的 CFX **自動申報**（D2）；其他入金交給 admin 判斷。
- 申報：`POST /v1/clients/{clientId}/deposit-declarations`（`referenceId`、`depositId`，不帶 `whitelistedWalletId`），走 M1 的佇列、輪詢、webhook、例外佇列。
- admin 入金頁：列表、狀態、手動申報或標記不申報、發行方錢包的 CFX 餘額。
- 通知 admin：需要判斷的入金、申報被拒、入金被隔離（M11 的 outbox）。
- `KYT_UNAVAILABLE` 至少隔 5 分鐘再用同一個 referenceId 重送（SPEC §4.6：KYT 結果快取 5 分鐘）。

**不做**：

- 外部地址登記與提領本身（另見[外部地址開發流程](digiquick-bond-cmtat-external-address-dev-plan.md)）。
- APP 畫面：入金是營運的事，客戶看不到。
- NFT 入金（SPEC §1.2 非目標）。
- 「不認得」這筆入金（API 不開放，SPEC §1.2）：不申報的入金在 DQ 標記，處理請 Aegis 依入金偵測信進行。
- 自動通知 Aegis 補幣：D5 只顯示餘額、低於門檻時通知 admin。

## 2. 開發前的決定

| # | 問題 | 建議 | 為什麼 |
| --- | --- | --- | --- |
| D0 | **分支** | api、admin 從 `origin/v2/develop` 開 `v2/feature/vault-deposit-declaration`；mockserver 從 `origin/main` 開 `feature/deposits`；文件 `docs/deposit-declaration` | — |
| D1 | **時程** | 現在開發，用 mockserver 測完開 PR；Step 2、3 交付測試憑證後在 Aegis Dev 聯測；Step 4 CMTAT 聯測前完成 | Step 3 才有入金端點；Step 4 的每筆 CMTAT 操作都要 gas |
| D2 | **哪些自動申報** | 同時符合才自動申報：錢包是 DQ 的發行方 `ADMIN`、`MAKER`、`CUSTODIAN` 或投資人 `CUSTODY`（`VaultWallets.purpose`）；`cmtatTokenId` 為 null；`symbol` 是該網路的原生幣（Conflux 為 `CFX`）。其他（`ISSUANCE_HOLDING`、代幣、DQ 不認得的錢包）→ `NEEDS_REVIEW`，通知 admin | gas 是唯一預期的入金（投資人託管錢包要付提領的 gas）。外部轉入的 CMTAT 代幣不在登記冊裡（例如投資人從外部地址轉回），申報入帳會讓冷錢包帳和登記冊不一致，要 admin 先釐清 |
| D3 | **admin 手動處理** | `NEEDS_REVIEW` 的入金：admin 可以「申報」（必填備註）或「不申報」（必填原因，之後請 Aegis 依入金偵測信處理）。CMTAT 代幣入金不能申報，只能「不申報」並聯絡 Aegis | 原生幣申報只影響 gas；代幣入帳會影響持倉，要先釐清來源 |
| D4 | **被拒與被隔離** | 申報 `REJECTED`（一般審核拒絕）→ deposit 回到 `REJECTED`，通知 admin，不自動重送；admin 可以用新的 referenceId 再申報（`-a<attempt+1>`，SPEC E-55）。`rejection.code = TECHNICAL_RETRY` → 照 M1 用新的 referenceId 自動重送。`QUARANTINED`（來源地址有問題，錢包被鎖）→ 通知 admin，不能再申報，聯絡 Aegis | SPEC §3.4.1、§3.5.11 |
| D5 | **gas 餘額** | admin 入金頁顯示每家發行方 admin、maker、custodian 錢包的 CFX `confirmedAmount`（`GET /v1/clients/{id}/wallets/{walletId}`）；新環境變數 `VAULT_GAS_LOW_WATER`（listener，選填，CFX 數量）：設定時，cron 發現低於門檻就通知 admin（每個錢包每次低於門檻一封）。不設定就不檢查 | gas 由 Aegis 補，但 DQ 最先知道哪家發行方要送單；門檻要等 Aegis 的低水位規劃（SPEC D6），先做成可選 |
| D6 | **補查頻率** | listener 新 cron 步驟，跟 `VAULT_RECONCILE_CRON_TIME` 同一個時間設定，但每 15 分鐘才列一次：對每個 `COMPLETED` 的 `VaultClient`（發行方與投資人）列 `status=PENDING_DECLARATION` 與 `REJECTED`，分頁 `limit=100`；投資人多時分批輪流列 | Aegis 的 reconciler 每 5 分鐘補發事件；DQ 這邊只是安全網。投資人託管錢包的 CFX 也自動申報，所以投資人也要補查 |
| D7 | **申報結果後的 deposit 狀態** | 申報請求到最終狀態時，`GET /v1/clients/{clientId}/deposits/{depositId}` 重讀一次：`COMPLETED`、`REJECTED`、`QUARANTINED` 以 deposit 的狀態為準 | 申報被拒時 deposit 可能是 `REJECTED` 或 `QUARANTINED`，只看申報請求分不出來 |
| D8 | **錯誤碼** | `422 DEPOSIT_NOT_DECLARABLE`：重讀 deposit，`UNDER_REVIEW`、`COMPLETED` 當成已申報（例如同一筆已經由別人申報）；其他狀態進例外佇列。`422 WALLET_LOCKED` → 例外佇列並通知 admin。`502 KYT_UNAVAILABLE` → 至少隔 5 分鐘、同一個 referenceId。`KYT_FAILED`、`KYT_NOT_AVAILABLE_FOR_NETWORK` → `NEEDS_REVIEW` 並附原因 | SPEC §3.5.11 的錯誤表；M1 的退避從 5 秒開始，`KYT_UNAVAILABLE` 前幾次一定還是 502 |
| D9 | **權限** | 查看 `VIEW_WALLETS`；申報、不申報 `SUBMIT_VAULT_REQUESTS`。不新增 `AdminAction` | 跟例外佇列同一群人 |
| D10 | **正式環境** | 正式託管模式的 custodian 是 Aegis 名下的營運錢包（SPEC A28），不在 DQ 客戶底下，不用 DQ 申報；admin、maker 仍要。D2 的規則照樣適用（DQ 只認得自己的錢包） | 不需要依環境改程式 |

## 3. 設計

### 3.1 資料（migration `1789000015000-AddVaultDeposits`）

| 表 | 重點欄位 |
| --- | --- |
| `VaultDeposits` | `depositId`（唯一，SPEC 的十進位字串）、`vaultClientId`、`vaultWalletId`（DQ 認得的錢包，否則 null）、`walletId`、`network`、`assetTypeId`、`symbol`、`decimals`、`cmtatTokenId`、`amount`（代幣單位字串）、`fromAddress`、`txHash`、`detectedAt`、`aegisStatus`（`OpenApiDepositStatus`，最後一次看到的）、`status`（第 3.2 節）、`handling`（`AUTO`、`MANUAL`）、`attempt`、`intentId`（目前的申報意圖）、`reviewNote`、`decidedBy`、`decidedAt`、`lastSyncedAt`、`createdAt`、`updatedAt` |

- `down()` 刪表。`NotificationKind` 是字串欄位，不用改 enum。

### 3.2 狀態

| `status` | 意思 | 從哪裡來 |
| --- | --- | --- |
| `NEEDS_REVIEW` | 等 admin 決定 | D2 不自動申報、D8 的 KYT 錯誤 |
| `DECLARING` | 申報已建立或送出，等 Aegis | 自動申報、admin 申報 |
| `COMPLETED` | 已入帳 | deposit `COMPLETED` |
| `REJECTED` | 申報被拒，可以再申報 | deposit `REJECTED` |
| `QUARANTINED` | 被隔離，錢包被鎖 | deposit `QUARANTINED` |
| `IGNORED` | admin 決定不申報 | D3 |

狀態由 `syncDeposit(depositId)` 從資料庫重算（鎖 `VaultDeposits` 那一列，讀申報請求與最後一次的 `aegisStatus`），webhook、輪詢、補查的先後與重複都不影響結果（同 M3 的 `syncIntent`）。

### 3.3 程式（digiquick-api）

- `core/vault/models/vault-request-spec.ts`：加 `VaultRequests.declareDeposit(clientId, { referenceId, depositId })`（`operationType: 'CRYPTO_DEPOSIT'`、`queueKey: null`）。referenceId：`dq-dep-<depositId>-a<attempt>`（64 字元以內）。
- `core/vault/services/vault-webhook-service.ts`：`eventType = DEPOSIT_DETECTED` 時，在同一個交易內交給新的 deposit handler（跟 M9 的 `operationEventHandler` 同一種注入方式），其他事件不變。callbackId 去重沿用；每筆 deposit 只有一則事件（SPEC §3.7.2），不用 seq 比較，之後的狀態看申報請求與 GET。
- `core/vault/models/vault-policy.ts`：`KYT_UNAVAILABLE` 的重送間隔最少 5 分鐘（D8）。
- 新模組 `core/vault-deposit/`：
  - `models/vault-deposit.ts`（純函式）：D2 的自動申報判斷、狀態推導、referenceId。單元測試。
  - `VaultDepositService`：`upsertFromView`（webhook 與補查共用；新的一筆依 D2 自動建立申報意圖）、`declare`、`ignore`、`syncDeposit`；監聽 M1 的 `vault.request-changed`、`vault.intent-changed`，申報請求到最終狀態時依 D7 重讀 deposit。
  - listener cron 步驟：補查（D6）、低水位（D5）、重新套用 `DECLARING` 的（安全網）。只在冷錢包設定存在時註冊。
  - main 與 listener 都要載入（webhook 在 main、輪詢在 listener，同 M3）。
- 通知（M11）：`DEPOSIT_NEEDS_REVIEW`、`DEPOSIT_REJECTED`（含 `QUARANTINED`）、`VAULT_GAS_LOW`，收件都是 admin；`dedupeKey` `<事件>:<depositId 或 walletId:次數>:admin`。

### 3.4 GraphQL（admin）

| | 權限 | 說明 |
| --- | --- | --- |
| `vaultDeposits(status, companyId)` | `VIEW_WALLETS` | 列表，附公司、錢包用途、申報請求（`VaultRequestView`，含 `review.aegisStage`、被拒原因） |
| `vaultGasBalances` | `VIEW_WALLETS` | 每家發行方 admin、maker、custodian 的 CFX `confirmedAmount`（即時查冷錢包，結果快取 1 分鐘） |
| `declareVaultDeposit(id, note)` | `SUBMIT_VAULT_REQUESTS` | `NEEDS_REVIEW`、`REJECTED` 才可以；代幣入金不行（D3） |
| `ignoreVaultDeposit(id, reason)` | `SUBMIT_VAULT_REQUESTS` | `NEEDS_REVIEW`、`REJECTED` 才可以 |

`api.graphql` 只加這次的型別。

### 3.5 digiquick-admin

- 新頁 `pages/vaultDeposits`（側邊欄「Cold-Wallet Deposits」）：
  - 上方：發行方錢包 gas 餘額表，低於門檻的標紅。
  - 列表：偵測時間、公司、錢包用途、幣別與數量、來源地址、txHash、狀態、處理方式；篩選狀態。
  - 操作：「DECLARE」（填備註）、「DO NOT DECLARE」（填原因）；申報請求的進度與例外操作沿用 `components/VaultRequests/`。
- `yarn codegen`，不手改 `utils/hooks/types.ts`。

### 3.6 mockserver

- 狀態加入金紀錄：`depositId`（遞增的十進位字串）、錢包、幣別、數量、來源、txHash、狀態。
- `POST /mock/deposits`（不驗簽）：模擬偵測到入金（錢包、`symbol` 或 `cmtatTokenId`、數量、來源地址），同 client 託管錢包互轉直接 `COMPLETED`，否則 `PENDING_DECLARATION` 並發 `DEPOSIT_DETECTED`。
- 端點 20：`GET /v1/clients/{clientId}/deposits`（`status`、`walletId`、`limit`、`cursor`）、`…/{depositId}`。
- 端點 21：`POST /v1/clients/{clientId}/deposit-declarations`：SPEC §3.5.11 的檢查表（404 不佔 referenceId、`DEPOSIT_NOT_DECLARABLE`、帶 `whitelistedWalletId` 時的五種 `details.reason`、KYT、`WALLET_LOCKED`、兩筆同時申報只建一張）；審核沿用現有的審核引擎，`COMPLETED` 時增加錢包資產的 `confirmedAmount`。
- referenceId 標記：沿用 `mock-reject`；新增 `mock-quarantine`（被拒後 deposit 變 `QUARANTINED`、錢包變 `LOCKED`）。
- `npm test` 補對應測試，README 的對照表加一列。

## 4. 開發流程

照 [DigiQuick 開發流程](digiquick-development-workflow.md) 第 6 節：

1. **開始前**：`git fetch origin`，開 D0 的分支。
2. **mockserver 先做**（第 3.6 節），api 的整合測試要用。
3. **api**：
   1. migration、entity（註冊到 `database/all-entities.ts`）。
   2. `models/vault-deposit.ts` 與單元測試；`vault-policy.ts` 的 `KYT_UNAVAILABLE`。
   3. `VaultRequests.declareDeposit`、webhook 分派。
   4. `VaultDepositService`、事件處理、cron 步驟。
   5. resolver、權限、通知模板。
   6. 整合測試，見第 5 節。
   7. `api.graphql`。
4. **admin**：`yarn codegen` 後做第 3.5 節。
5. **每個 repo commit 前**：api `yarn lint`、`yarn build main`、`yarn build listener`；admin `yarn lint`、`yarn build`；mockserver `npm test`。pre-commit 不可跳過。
6. **commit／push／開 PR 只在使用者要求時做**：api、admin base `v2/develop`，mockserver base `main`，說明互相連結；列出 migration `1789000015000-AddVaultDeposits`、新環境變數 `VAULT_GAS_LOW_WATER`（listener，選填）。
7. **不做**：合併 PR、推到 `develop`／`main`、打 tag、上正式環境。
8. 開發紀錄寫成 `digiquick-bond-cmtat-deposit-declaration-dev-notes.md`。

## 5. 測試計畫

| 層 | 內容 |
| --- | --- |
| 單元 | D2 的判斷（各種錢包用途、原生幣與代幣、DQ 不認得的錢包）；狀態推導；referenceId；`KYT_UNAVAILABLE` 的間隔 |
| 整合（Postgres + mockserver） | maker 錢包收到 CFX → webhook → 自動申報 → mock 核准 → `COMPLETED`、錢包 `confirmedAmount` 增加；同一事件重送只處理一次；事件遺失 → 補查 cron 建立並申報；投資人託管錢包入金 → `NEEDS_REVIEW` 與通知 → admin 申報 → 完成；代幣入金不能申報、只能不申報；`mock-reject` → `REJECTED` → admin 再申報（`-a2`）完成；`mock-quarantine` → `QUARANTINED` 不能再申報；`DEPOSIT_NOT_DECLARABLE` 且 deposit 已 `UNDER_REVIEW` → 當成已申報；`KYT_UNAVAILABLE` → 5 分鐘後同 referenceId 重送；`WALLET_LOCKED` → 例外佇列；低水位通知只寄一次；權限 |
| 回歸 | 完整 `yarn test`（含 M1–M11）、M9 對 Aegis 後台事件的處理不受 `DEPOSIT_DETECTED` 影響；api、admin build；mockserver `npm test` |
| 畫面 | headless Chrome：admin 入金頁的列表、申報、不申報、gas 餘額 |
| Aegis Dev 聯測（Step 2、3 交付後） | 照 SPEC Step 3 驗收 7：Aegis 從 faucet 打 CFX 到發行方 maker 錢包 → DQ 收到 `DEPOSIT_DETECTED`（簽章正確）→ 自動申報（不帶白名單錢包）→ Supervisor 核准 → `COMPLETED`、`confirmedAmount` 增加；Aegis 拒絕一筆，DQ 顯示原因、admin 再申報；admin、custodian 錢包各一筆 |

## 6. 要問 Aegis 的事

1. 含入金的串接指南（v0.13？）什麼時候發布？`DepositView` 的 CFX 在 `assetTypeId`、`symbol` 會是什麼值（D2 用 `symbol = CFX` 且 `cmtatTokenId = null` 判斷原生幣）？
2. DQ 不申報的入金（例如投資人從外部地址把代幣轉回託管錢包、`ISSUANCE_HOLDING` 收到的入金），Aegis 的入金偵測信是否足以讓 Aegis 處理（退回或其他）？DQ 需不需要做別的事？
3. Aegis 補 gas 的來源地址固定嗎？固定的話 DQ 可以只自動申報來自這些地址的 CFX，其他的 CFX 也交給 admin 判斷，比 D2 更保守。
4. Supervisor 審核 gas 申報要多久？Step 4 聯測前要預留多少時間讓 admin、maker、custodian 錢包的 CFX 入帳？
5. 低水位門檻（SPEC D6）由誰監控？如果是 Aegis 監控，D5 的通知只當成 DQ 這邊的提醒。
6. ~~Step 5 驗收範圍~~ 投資人提領已開放，SPEC Step 5 驗收 3 的「SELF 提領」與產品一致，不用再問。

## 7. 風險與注意

- **審核時間**：每筆 gas 入金都要 Supervisor 核准才可用；Aegis 補幣、DQ 申報、Aegis 核准，中間任何一步慢了，發行方的 CMTAT 操作就會 `INSUFFICIENT_GAS_FEE`（M1 例外佇列）。聯測與上線前要先補好幣、等入帳。
- **自動申報的範圍**：D2 只看「DQ 的發行方營運錢包或投資人託管錢包 + 原生幣」，不看來源。有人轉 CFX 到這些錢包也會被自動申報；Supervisor 仍會依來源地址與 KYT 審核，必要時隔離。第 6 節第 3 題可以收緊。
- **隔離會鎖錢包**：`QUARANTINED` 會讓錢包 `LOCKED`；如果是 maker 錢包，該發行方所有 CMTAT 操作都會停住。admin 要盡快聯絡 Aegis。
- **欄位還沒在指南定案**：本文件依 SPEC v0.10，指南 v0.12 只寫了「Step 3 定案後提供」。新指南發布後先核對 `DepositView`、錯誤碼與 webhook 內容，再開 PR。
- **Step 3 前已偵測的入金**：SPEC 說 Step 3 上線時，Aegis 的 reconciler 會補發還在待申報的紀錄，所以 Dev 上之前補的測試 CFX 會一次湧進來，D2 會一起自動申報。
