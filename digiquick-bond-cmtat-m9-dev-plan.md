# DigiQuick bond 冷錢包 CMTAT：M9 登記冊與對帳開發流程

- 日期：2026-12-03
- 依據：[開發功能與工時估算](digiquick-bond-cmtat-dev-estimate.html) 的 M9、[整體改動說明](digiquick-bond-cmtat-vault-changes.md) 第 1、6、7.3、8、11 節、[串接指南 v0.7](digiquick-integration-guide-v0.7.md) 第 5、9、10 節、[M1 開發紀錄](digiquick-bond-cmtat-m1-dev-notes.md)（webhook 存下的後台事件）、[M8 開發流程](digiquick-bond-cmtat-m8-dev-plan.md) D8、[M8 開發紀錄](digiquick-bond-cmtat-m8-dev-notes.md) 第 5 節
- 流程：[DigiQuick 開發流程](digiquick-development-workflow.md)（第 6 節 AI 規則）
- Repo：`digiquick-api`、`digiquick-app`、`digiquick-admin`
- 基準：`origin/v2/develop`（api `34f1c92`、app `f643a84`、admin `2ae45af`，已含 M8：三個 M8 PR 在 2026-12-03 合併）
- 狀態：使用者要求直接開發到開 PR，第 2 節的決定由 AI 照「建議」採用（沒有先問使用者），review 時可以改。結果見 [M9 開發紀錄](digiquick-bond-cmtat-m9-dev-notes.md)（已開 PR：api #61、app #137、admin #129）

M9 接在 M8 的交割之後：DigiQuick 的**鏈下登記冊**是持有人的權威紀錄（改動說明第 1 節）。mint 完成時寫進登記冊；定期拿登記冊、冷錢包的帳、鏈上餘額三方對帳；記錄日做持倉快照；Aegis 在後台對代幣做的暫停、凍結、強制轉移、停用，收到 webhook 後落地、告警，並觸發對帳。

估算 11.5 人天（後端 6、admin 3.5、APP 2）：

| 項目 | 估算 | 內容 |
| --- | --- | --- |
| 登記冊後端 | 4 | `RegisterEntry`、記錄日 `HoldingSnapshot`、持有人查詢與三方對帳 |
| Aegis 後台事件 | 2 | 暫停、凍結、強制轉移、停用的 webhook 落地、更新登記冊、告警 |
| admin 持有人與對帳頁 | 3.5 | 快照、對帳結果與差異 |
| APP 持有人與持倉 | 2 | 發行方的持有人頁；投資人的我的持倉 |

估算沒有涵蓋的：`MANAGE_REGISTER` 權限（約 0.5 人天，同 M7、M8）；`ISSUED` 改成等對帳一致（D5，改 M8 的流程與測試，約 0.5 人天）。

## 1. 範圍

**做**：

- 登記冊：只能新增的異動紀錄（`RegisterEntries`），每位持有人的持倉是異動加總。M8 的 mint 完成時，同一個交易寫入發行（`ISSUE`）異動；既有的已交付資料由 migration 補寫。
- 三方對帳：每檔 bond 比對 **DigiQuick 登記冊**、**冷錢包的帳**（holders 的 `confirmedAmount`）、**鏈上**（holders 的 `balance`、代幣的 `onChain.totalSupply`）。結果與每個錢包的差異存起來。
- 進入 `ISSUED` 要三方對帳一致（改動說明第 6 節表格；M8 D8 留到 M9）。
- 記錄日持倉快照（`HoldingSnapshots`）：admin 手動，或 bond 的 `recordDate` 過了之後 cron 自動做。
- Aegis 後台事件（`VaultOperationEvents`）：webhook（`referenceId` 為 null）落地、告警、觸發該發行方 bond 的對帳；admin 確認已處理。M1 已經存在 `VaultCallbacks` 的事件由 migration 補進來。
- 登記冊對齊：強制轉移等鏈上變動**不會自動改登記冊**；對帳不一致時，admin 確認鏈上與冷錢包的帳一致後，填原因把登記冊對齊（寫 `ADJUSTMENT` 異動）。
- 對外資料：admin 看全部（持有人、異動、對帳、快照、後台事件）；發行方看自己 bond 的持有人、對帳狀態、快照；投資人看自己的持倉。

**不做**（之後的里程碑）：

- 轉讓、換錢包、贖回寫進登記冊（M10：`BURN_AND_MINT`、`BATCH_BURN` 完成時寫 `TRANSFER`、`REDEEM` 異動）。
- email 告警與通知（M11）；M9 的告警是 log（`error` 等級）加 admin 頁面上的未處理事件。
- 外部地址（`ISSUER_EXTERNAL`、`INVESTOR_EXTERNAL`）的持有人：首發不開放外部地址，對帳仍會查，有餘額就算不一致。

## 2. 開發前的決定

使用者要求直接開發，以下全部照「建議」，在開發紀錄第 0 節列出，review 時可以改。

| # | 問題 | 決定（建議） | 為什麼 |
| --- | --- | --- | --- |
| D0 | **分支** | 三個 repo 從 `origin/v2/develop` 開 `v2/feature/m9-bond-register` | M8 已合併 |
| D1 | **登記冊的形式** | 只能新增的異動表 `RegisterEntries`：bond（`assetId`）、持有人（`holderType` INVESTOR／ISSUER、`investorId` 或 `companyId`）、託管錢包 `walletId`、`units`（帶正負號的整數字串，代幣最小單位）、`kind`（`ISSUE`、`ADJUSTMENT`；M10 加 `TRANSFER`、`REDEEM`）、來源（`mintBatchId` 或 `reconciliationId`＋`operationEventId`）、原因、操作人、時間。DB trigger 擋 UPDATE、DELETE。持倉 = 同一 bond、同一錢包的異動加總 | 權威紀錄要能追溯每一筆變動；只存結果的話，改錯就沒有痕跡 |
| D2 | **什麼時候寫入** | M8 的 mint 批次 `COMPLETED` 時，同一個交易每筆分配寫一筆 `ISSUE`（`units` = 分配量，來源 `mintBatchId`）。migration 依既有 `Settlements.mintedAt` 補寫 | 冷錢包的帳記好才會 `COMPLETED`（指南第 5 節），這時三方應該一致 |
| D3 | **三方對帳怎麼比** | 一次對帳一檔 bond：`GET …/cmtat/tokens/{id}`（`totalSupply`、`paused`、`deactivated`）＋ holders 四種 type 依序翻頁（每頁 25，不併發，指南第 9 節）。每個錢包一列：登記冊持倉、冷錢包的帳（`confirmedAmount`；外部地址沒有這個值）、鏈上（`balance`），另記 `isFrozen`、`frozenTokens`、`isAllowlisted`。三個值都相等才算一致；另比登記冊合計與 `totalSupply`。登記冊有、holders 沒有列出的錢包也要一列。全部一致 → `MATCHED`；任一不一致 → `MISMATCHED`；冷錢包連不上或非 200 → `ERROR`。金額依 `decimals` 換成最小單位比較 | 改動說明第 1 節「三方對帳」；holders 同時給冷錢包的帳與鏈上餘額 |
| D4 | **什麼時候對帳** | (a) listener cron「Reconcile Bond Register」，新的選填環境變數 `REGISTER_RECONCILE_CRON_TIME`，預設每小時；只對 `SETTLING`（分配都已最終）與 `ISSUED` 的 bond，一檔一檔做。(b) 收到後台事件後，對該發行方的這些 bond。(c) admin 按「立即對帳」。(d) D5 的發行確認 | holders 要讀鏈，不能太頻繁；事件後立即對帳才能及早發現強制轉移 |
| D5 | **`ISSUED` 要對帳一致** | 改 M8 D8：分配都已最終、至少一筆 `MINTED` 時，bond 留在 `SETTLING`，commit 後立即對帳；`MATCHED` → `ISSUED`（事件 `SETTLEMENT_COMPLETED`，SYSTEM，附對帳 id）。不一致或 `ERROR` 時留在 `SETTLING`，cron 會再對，admin 看得到差異。全部註銷 → `CANCELLED` 不變（沒有發行，不用對帳） | 改動說明第 6 節：`ISSUED` 的條件包含「三方對帳一致」；M8 明確留到 M9 |
| D6 | **後台事件落地** | webhook `referenceId` 為 null、`operationType = CMTAT_CALL` 時，在收 webhook 的同一個交易寫 `VaultOperationEvents`（`requestId` 唯一，`seq` 較大才更新）：`clientId`、`cmtatAction`（`PAUSE`、`UNPAUSE`、`DEACTIVATE`、`FREEZE`、`UNFREEZE`、`FREEZE_PARTIAL`、`UNFREEZE_PARTIAL`、`FORCED_TRANSFER`）、`status`、`txHash`、發生時間、對應的發行方（`clientId` → `VaultClients`）。`COMPLETED` 時 log `error`（告警）並觸發該發行方 bond 的對帳；admin 填備註確認已處理。不改 bond 主狀態。migration 從 `VaultCallbacks` 補寫 | 改動說明第 6 節：記錄事件、更新登記冊並告警，不改主狀態。**事件本身沒有代幣、對象、數量**（指南第 5 節 RequestView 只有 `clientId`、`cmtatAction`、`result.txHash`），所以影響要靠對帳查出來 |
| D7 | **登記冊對齊** | 鏈上變動不會自動改登記冊。對帳 `MISMATCHED` 時，admin（`MANAGE_REGISTER`）勾選差異列、填原因（必填，≤ 500 字）、可選關聯的後台事件 → 每列寫一筆 `ADJUSTMENT`（`units` = 鏈上 − 登記冊）。只允許「冷錢包的帳 = 鏈上」、而且錢包對得到 DigiQuick 的投資人或發行方的列；完成後自動再對帳一次。只能對齊最新一次對帳 | 登記冊是權威紀錄，改它要有人負責、有原因；兩邊不一致時鏈上值本身還不確定，不能拿來改登記冊；對不到持有人的錢包要另外查 |
| D8 | **凍結、暫停、停用** | 不是持倉異動，不寫 `RegisterEntries`。持有人的凍結狀態、部分凍結數量取最新一次對帳；bond 顯示代幣是否暫停、停用 | 凍結不改變持有，只限制轉讓；以鏈上為準最單純 |
| D9 | **記錄日快照** | `HoldingSnapshots`＋`HoldingSnapshotLines`：記錄日（香港日期）**必須早於今天**，持倉 = 記錄日結束（香港 23:59:59.999）前的異動加總；同一 bond 同一記錄日只能一份（唯一鍵），不能改刪；記下當時最新的對帳 id 與狀態。admin 手動做，或 cron 在 bond 的 `recordDate` 過了之後自動做（同一個 cron） | 記錄日當天還可能有異動，要等那天結束才確定；快照是付息、贖回的依據（M10），不能重做 |
| D10 | **權限** | 新增 `AdminAction.MANAGE_REGISTER`（立即對帳、做快照、對齊登記冊、確認後台事件）。看登記冊、對帳、快照、事件沿用 `VIEW_OFFERINGS`。同 M7、M8：migration 加 enum 值不指派，初始權限與 `scripts/grant-admin-actions.ts` 指派 | 改動說明第 5 節的 admin 權限；對齊會改權威紀錄，要另外授權 |
| D11 | **發行方看到什麼** | 自己 bond（`SETTLING`、`ISSUED`）的持有人：投資人名稱、持倉、占已發行的比例、是否凍結；登記冊合計；最新對帳的狀態與時間（不給冷錢包與鏈上的逐列數字）；快照清單與明細 | 改動說明第 5 節：發行方看持有人；差異由 DigiQuick 處理 |
| D12 | **投資人看到什麼** | 新頁 **My Holdings**：每檔持有的 bond（名稱、代號、持倉、是否凍結、第一次交付時間）。只看自己的 | 改動說明第 9 節「我的持倉」 |

## 3. 設計

### 3.1 對帳與狀態

```
mint 批次 COMPLETED ──▶ 寫 ISSUE 異動（同一個交易）
分配都最終、至少一筆 MINTED ──▶ bond 留在 SETTLING ──commit 後對帳──▶ MATCHED ──▶ ISSUED
                                                              └─▶ MISMATCHED／ERROR：留在 SETTLING，cron 再對
後台事件 COMPLETED ──▶ VaultOperationEvents（告警）──▶ 該發行方的 bond 對帳
對帳 MISMATCHED ──admin 對齊（ADJUSTMENT）──▶ 再對帳
```

- 對帳列：`walletId`（或外部地址 id）、`holderType`、`investorId`／`companyId`（對得到時）、`registerUnits`、`ledgerUnits`（冷錢包的帳，外部地址為 null）、`chainUnits`、`isFrozen`、`frozenUnits`、`isAllowlisted`、`matched`。
- 對帳結果：`status`、`trigger`（`CRON`、`EVENT`、`ADMIN`、`ISSUE_CHECK`、`ALIGNMENT`）、`registerTotal`、`chainTotalSupply`、`paused`、`deactivated`、`error`、開始與結束時間、操作人。
- 對帳不鎖 bond（要呼叫冷錢包）；讀登記冊後才查冷錢包，存結果時再讀一次登記冊合計，期間有新異動就標 `MISMATCHED` 並註明，下次再對。D5 的 `ISSUED` 在鎖住 bond 後再確認「分配都最終」與「這次對帳之後沒有新異動」。

### 3.2 資料（migration `1789000010000-AddBondRegister`）

| 表 | 重點欄位 |
| --- | --- |
| `RegisterEntries` | D1；只能新增（trigger） |
| `Reconciliations` | 3.1 的對帳結果 |
| `ReconciliationLines` | 3.1 的對帳列 |
| `HoldingSnapshots` | `assetId`、`recordDate`（唯一：`assetId`＋`recordDate`）、`asOf`、`totalUnits`、`reconciliationId`、`reconciliationStatus`、`createdBy`（null 為 cron）；只能新增 |
| `HoldingSnapshotLines` | `snapshotId`、持有人、`walletId`、`units`；只能新增 |
| `VaultOperationEvents` | D6：`requestId`（唯一）、`callbackId`、`seq`、`clientId`、`issuerCompanyId`、`cmtatAction`、`status`、`txHash`、`occurredAt`、`acknowledgedBy`、`acknowledgedAt`、`note` |

- `AdminAction` 加 `MANAGE_REGISTER`；`insert-default-permissions.ts`、初始 Super Admin 權限加上。
- 補寫：既有 `Settlements.mintedAt` → `ISSUE` 異動；既有 `VaultCallbacks`（`referenceId` 為 null、`OPERATION_STATUS_CHANGED`）→ `VaultOperationEvents`，照常列為未處理（只有開發、測試環境會有舊事件，由 admin 確認）。

### 3.3 服務（新模組 `core/register/`）

- `RegisterService`：`recordIssue(mintBatch, lines, queryRunner)`（M8 呼叫）、持倉查詢、`align(reconciliationId, walletIds, reason, operationEventId, adminId)`。
- `ReconciliationService`：`reconcile(assetId, trigger, adminId?)`、`reconcileDue()`（cron）、`reconcileIssuer(issuerCompanyId)`（事件）；D5 的 `ISSUED`。
- `HoldingSnapshotService`：`take(assetId, recordDate, adminId?)`、`takeDue()`（cron）。
- `VaultOperationEventService`：webhook 時寫事件（M1 的 `VaultWebhookService` 呼叫）、`acknowledge(id, note, adminId)`。
- 純邏輯（`core/register/models/`）：持倉加總、金額換算、對帳比對、對齊的 delta 與檢查、記錄日的截止時間。

### 3.4 GraphQL（草案）

| | 誰 | 說明 |
| --- | --- | --- |
| `bondRegisters` | admin `VIEW_OFFERINGS` | 冷錢包 bond（`SETTLING`、`ISSUED`、之後）清單：持有人數、合計、最新對帳、未處理事件數 |
| `bondRegister(assetId)` | admin `VIEW_OFFERINGS`；發行方（自己的） | 持有人、異動（admin）、最新對帳（發行方只有狀態）、快照、代幣暫停／停用 |
| `reconciliation(id)` | admin `VIEW_OFFERINGS` | 對帳列 |
| `holdingSnapshot(id)` | admin；發行方（自己的） | 快照明細 |
| `vaultOperationEvents(acknowledged)` | admin `VIEW_OFFERINGS` | 後台事件 |
| `reconcileBond(assetId)` | admin `MANAGE_REGISTER` | 立即對帳 |
| `takeHoldingSnapshot(assetId, recordDate)` | admin `MANAGE_REGISTER` | D9 |
| `alignRegister(reconciliationId, walletIds, reason, operationEventId)` | admin `MANAGE_REGISTER` | D7 |
| `acknowledgeVaultOperationEvent(id, note)` | admin `MANAGE_REGISTER` | D6 |
| `myHoldings` | 投資人 | D12 |

## 4. 開發流程

照 [DigiQuick 開發流程](digiquick-development-workflow.md) 第 6 節：

1. **開始前**：三個 repo `git fetch origin`，從 `origin/v2/develop` 開 `v2/feature/m9-bond-register`。
2. **api 先做**：
   1. migration、entity（含補寫）。
   2. 純邏輯與單元測試。
   3. 服務：登記冊寫入（接 M8 mint 完成）、對帳、`ISSUED` 改為等對帳、快照、後台事件（接 M1 webhook）、對齊。
   4. DTO、resolver、權限。
   5. listener cron「Reconcile Bond Register」（對帳＋自動快照）。
   6. 整合測試：Postgres（假的 holders 來源）與 mock server（真的 holders、`/mock/aegis-operations` 模擬後台操作），見第 5 節。
   7. `api.graphql` 只加這次的型別。
3. **admin**：新頁面 **Bond Register**（`/bondRegister`）：bond 清單；登記冊視窗（持有人、對帳結果與差異、立即對帳、對齊、快照、異動）；未處理的後台事件與確認。`yarn codegen`。
4. **app**：發行方 bond 列表加 **HOLDERS**（持有人、對帳狀態、快照）；投資人新頁 **My Holdings**。`yarn codegen`。
5. **每個 repo commit 前**：`yarn lint` 與 CI 的 build，前端 pre-commit 不可跳過。
6. **commit／push／開 PR**（使用者已要求）：三個 PR base 都是 `v2/develop`，說明互相連結、標明要一起合併；列出 migration、新的 `AdminAction`、新的選填環境變數 `REGISTER_RECONCILE_CRON_TIME`。
7. **不做**：合併 PR、推到 `develop`／`main`、打 tag、上正式環境。
8. 開發紀錄寫成 `digiquick-bond-cmtat-m9-dev-notes.md`。

## 5. 測試計畫

| 層 | 內容 |
| --- | --- |
| 單元 | 持倉加總（多筆、正負、0 不列）；`decimals` 換算（0、2、18，錯誤格式）；對帳比對（全一致、帳與鏈不同、登記冊沒有的錢包、holders 沒列的錢包、合計與 totalSupply 不同、外部地址有餘額）；對齊的 delta 與限制（帳≠鏈、對不到持有人、已一致的列）；記錄日（今天、未來、不存在的日期）與截止時間 |
| 整合（Postgres，假的 holders 來源） | mint 完成寫 `ISSUE`、重複事件不重寫；`ISSUED` 等對帳：一致 → `ISSUED`、不一致 → 留 `SETTLING`、修好後 cron → `ISSUED`；對帳期間有新異動不會誤判；後台事件落地、重複 webhook、`seq` 較舊不覆蓋、觸發對帳、確認；對齊寫 `ADJUSTMENT` 後再對帳一致；對齊的限制；異動與快照不能改刪；快照的截止時間與唯一；cron 自動快照；權限：發行方只看自己的、投資人只看自己的 |
| 整合（Postgres＋mock server） | 交割 → mint → 對帳 `MATCHED` → `ISSUED`；`/mock/aegis-operations` 強制轉移 → webhook → 事件 → 對帳 `MISMATCHED`（兩個錢包的差異）→ 對齊 → `MATCHED`；凍結 → 對帳顯示凍結、仍一致；暫停 → 對帳顯示暫停 |
| 回歸 | 完整 `yarn test`（含 M1–M8；M8 的 `ISSUED` 斷言改成經過對帳）、三個 repo 的 build |

## 6. 風險與注意

- **事件沒有細節**：Aegis 後台事件只有 `cmtatAction` 和 `txHash`，看不出哪檔代幣、哪個錢包、多少；靠事件後對帳找出差異。發行方有多檔 bond 時會全部對一次。
- **holders 要讀鏈**：翻頁不併發，cron 一檔一檔做；預設每小時。
- **對帳期間的異動**：對帳不鎖 bond；存結果前檢查登記冊有沒有變（3.1）。
- **`ISSUED` 變慢**：要等冷錢包回應；冷錢包不可用時 bond 會停在 `SETTLING`，cron 會補。
- **權威紀錄的修改**：只有 `ADJUSTMENT`，要原因、要權限，DB trigger 擋改刪。
