# DigiQuick bond 冷錢包 CMTAT：M8 交割與逾期註銷開發流程

- 日期：2026-12-03
- 依據：[開發功能與工時估算](digiquick-bond-cmtat-dev-estimate.html) 的 M8、[整體改動說明](digiquick-bond-cmtat-vault-changes.md) 第 5、6、6.3、7.1、7.4、8 節、[串接指南 v0.7](digiquick-integration-guide-v0.7.md) 第 4、5、7.3 ⑪⑫、8 節、[M7 開發流程](digiquick-bond-cmtat-m7-dev-plan.md)、[M7 開發紀錄](digiquick-bond-cmtat-m7-dev-notes.md) 第 5 節
- 流程：[DigiQuick 開發流程](digiquick-development-workflow.md)（第 6 節 AI 規則）
- Repo：`digiquick-api`、`digiquick-app`、`digiquick-admin`
- 基準：`origin/v2/develop`（api `1e65e2c`、app `4447e24`、admin `8ccdd40`，已含 M7：三個 M7 PR 在 2026-12-02 合併）
- 狀態：使用者要求直接開發到開 PR，第 2 節的決定由 AI 照「建議」採用（沒有先問使用者），review 時可以改。開發已完成並開 PR（api #60、app #136、admin #128），結果見 [M8 開發紀錄](digiquick-bond-cmtat-m8-dev-notes.md)

M8 接在 M7 的 `ALLOCATED` 之後：獲配投資人付款，admin 確認全額到帳；已付款的分配累積成批送 `BATCH_MINT` 到投資人的託管錢包；付款期限過了還沒付款的，admin 確認後註銷（`CANCELLED_UNPAID`），並把託管錢包移出 allowlist。每筆分配都已交付或已註銷後，bond 進入 `ISSUED`。

估算 12.5 人天（後端 6、admin 3.5、APP 3）：

| 項目 | 估算 | 內容 |
| --- | --- | --- |
| 交割後端 | 4 | `Settlement`、admin 確認全額付款、累積成批送 `BATCH_MINT`、推進到 `ISSUED` |
| 逾期註銷後端 | 2 | 逾期清單、admin 確認後註銷、`AllocationCancellation`、移出 allowlist（合併成批） |
| admin 付款確認與逾期清單 | 3.5 | 確認到帳、送 mint、逾期註銷操作 |
| APP 交割畫面 | 3 | 投資人看付款狀態與交付進度；發行方看交割進度與註銷紀錄 |

估算沒有涵蓋的：`CONFIRM_PAYMENTS` 權限的 migration 與指派（約 0.5 人天，同 M7 做法）。

## 1. 範圍

**做**：

- bond 狀態 `ALLOCATED` → `SETTLING` → `ISSUED`（改動說明第 6 節），以及全部獲配都逾期註銷時 `ALLOCATED` → `CANCELLED`（D8）。
- 付款確認：admin（`CONFIRM_PAYMENTS`）逐筆確認全額到帳，填實收金額、到帳日、銀行參考號；分配改成 `PAID`，寫 `Settlements`。
- 交付：admin 把「已付款、未送出」的分配合成一批送 `BATCH_MINT`（每個請求最多 20 個對象），完成後分配改成 `MINTED`。被拒、失敗走 M1 例外佇列。
- 逾期註銷（第 6.3 節）：付款期限過了、還沒確認付款的分配列成逾期清單；admin 選一或多筆、填原因後註銷：分配改成 `CANCELLED_UNPAID`、寫只能新增的 `AllocationCancellations`、送 `BATCH_SET_ALLOWLIST`（`allowlistStatus: false`）把託管錢包移出 allowlist（同一次操作合成一批）。
- 投資人資格在分配通過後失效（M7 開發紀錄第 5 節留下的）：確認付款時再檢查資格，失效就擋；這種分配可以在付款期限前註銷（D7）。
- 對外資料：發行方看自己 bond 每位投資人的付款、交付、註銷紀錄；投資人看自己的付款狀態與交付進度、註銷紀錄；admin 看全部。

**不做**（之後的里程碑）：

- 三方對帳（DigiQuick、冷錢包 holders、鏈上）與登記冊（M9）。進入 `ISSUED` 只看 DigiQuick 的分配都到最終狀態。
- email 通知：付款提醒、逾期註銷、已交付（M11）。
- 部分付款、退款流程：只接受全額（第 6.3 節）；部分到帳的款項在鏈外退回，系統不記錄。
- 撤銷付款確認：M8 不提供（D12）。
- 投資人自己的外部地址、提領（之後的里程碑）。

## 2. 開發前的決定

使用者要求直接開發，以下全部照「建議」，在開發紀錄第 0 節列出，review 時可以改。

| # | 問題 | 決定（建議） | 為什麼 |
| --- | --- | --- | --- |
| D0 | **分支** | 三個 repo 從 `origin/v2/develop` 開 `v2/feature/m8-bond-settlement` | M7 已合併 |
| D1 | **`Settlement` 的粒度** | 每筆分配最多一列（`allocationId` 唯一），確認付款時建立；記應付金額、幣別、付款期限（從分配抄）、實收金額、到帳日、銀行參考號、確認人與時間、所在的 mint 批次、交付時間 | 第 8 節：`Settlement` 是應付、付款確認與對應的 `BATCH_MINT` 請求 |
| D2 | **全額付款**怎麼確認 | admin 填實收金額，必須**等於**應付金額（同幣別、2 位小數）；到帳日不能晚於今天（香港）；銀行參考號必填（≤ 100 字）。不等於就拒絕 | 第 6.3 節：只接受全額，部分付款不算確認 |
| D3 | **什麼時候可以確認付款** | 分配表 `APPROVED`、這筆 `APPROVED`（還沒付款也沒註銷）、獲配 > 0。期限過了但還沒註銷的仍可以確認（款項可能晚一點入帳查到）。確認時再檢查投資人資格（M6 D5）：失效就擋，請 admin 走註銷（D7） | 第 6.3 節逾期由 admin 決定註銷，不自動；資格失效時不能交付（第 7.1 節「投資人資格失效時關閉」） |
| D4 | **進入 `SETTLING`** | 第一筆付款確認的同一個交易內 `ALLOCATED` → `SETTLING`（事件 `PAYMENT_CONFIRMED`，操作人 ADMIN） | 第 6 節表格：至少一位投資人付款已確認 |
| D5 | **mint 怎麼成批** | 不自動送。admin 在交割畫面按「送出 mint」：所有「已付款、還沒在批次裡」的分配，每 20 筆一個 `MintBatch`，一個批次一個意圖、一個 `BATCH_MINT` 請求（referenceId `dq-mint-<批次 id>`）。要先確認 allowlist `COMPLETED` | 第 6 節「累積到一定人數或時間就送一批」：每批都要 Aegis 人工審核，送的時機交給營運決定最單純；一批一個請求，請求失敗就知道哪幾筆沒交付 |
| D6 | **mint 結果** | 意圖 `COMPLETED`：批次內分配 → `MINTED`、記交付時間。意圖 `FAILED`（admin 關閉例外、沒有重送）：批次 `FAILED`，分配回到「已付款、待送出」，可以下次再送。`ATTENTION_REQUIRED`：在交割畫面顯示，照 M1 例外佇列重送（換 referenceId） | 意圖 `FAILED` 代表唯一的請求已是沒有成功的最終狀態（M1：`TIMEOUT`、`STATE_UNKNOWN` 不算最終），鏈上沒有 mint，再送不會重複發行 |
| D7 | **逾期註銷** | 逾期清單：`APPROVED`（未付款）且付款期限（香港日期）早於今天。admin 選一或多筆、填原因（必填，≤ 500 字）後註銷：分配 → `CANCELLED_UNPAID`、每筆寫 `AllocationCancellations`、同一次操作的錢包合成一個意圖，每 20 個一個 `BATCH_SET_ALLOWLIST`（`false`），referenceId `dq-alloc-<分配表 id>-rm<第幾次註銷>-<第幾批>`。期限還沒到的分配，只有投資人資格已失效時才能註銷。要先確認 allowlist `COMPLETED`（否則錢包可能還沒加進去） | 第 6.3 節：admin 確認後註銷、不自動；同一天合併成一批由 admin 一次選多筆達成；不重新分配、不延期 |
| D8 | **bond 最終狀態** | 每筆獲配 > 0 的分配都是 `MINTED` 或 `CANCELLED_UNPAID`：至少一筆 `MINTED` → `ISSUED`（事件 `SETTLEMENT_COMPLETED`，SYSTEM）；全部註銷（一定還在 `ALLOCATED`）→ `CANCELLED`（事件 `ALL_ALLOCATIONS_CANCELLED`，ADMIN），狀態圖加 `ALLOCATED → CANCELLED` | 第 6 節的 `ISSUED` 條件；全部註銷時沒有發行，沒有其他合適的終點。三方對帳在 M9 |
| D9 | **權限** | 新增 `AdminAction.CONFIRM_PAYMENTS`（migration 加 enum 值，同 M7 不在 migration 指派；初始權限與 `scripts/grant-admin-actions.ts` 指派）。確認付款、送 mint、逾期註銷都要它；看交割沿用 `VIEW_OFFERINGS` | 第 5 節已列 `CONFIRM_PAYMENTS`、第 6.3 節逾期註銷由 `CONFIRM_PAYMENTS` 執行 |
| D10 | **投資人看到什麼** | `InvestorAllocationStatus` 加：`PAID`（付款已確認、待交付）、`DELIVERING`（交付中：mint 已送出）、`DELIVERED`（已交付）、`CANCELLED_UNPAID`（逾期註銷，附時間與原因）；`ALLOCATED` 照舊是「已分配、待付款」 | 第 6 節：付款確認後是「交付中」，`COMPLETED` 後計入持倉；第 6.3 節註銷紀錄投資人看得到 |
| D11 | **發行方看到什麼** | 分配視窗通過後加「交割」：每位投資人的狀態、付款確認時間、交付時間；合計（已付款、已交付、已註銷、未付款）；註銷紀錄（投資人、原分配量、應付金額、期限、時間、原因）。看不到銀行參考號以外的 admin 內部資料：參考號與實收金額也給發行方看 | 第 5 節：發行方看得到付款狀態、逾期註銷紀錄的逐筆明細 |
| D12 | **撤銷付款確認** | 不提供。確認前要對過帳；確認錯誤由工程處理資料 | 確認後可能已送 mint；撤銷要處理鏈上狀態，範圍大 |

## 3. 設計

### 3.1 狀態

```
bond:        ALLOCATED ──(第一筆付款確認)──▶ SETTLING ──(全部 MINTED／CANCELLED_UNPAID)──▶ ISSUED
             ALLOCATED ──(全部 CANCELLED_UNPAID)──▶ CANCELLED
分配（獲配 > 0）：APPROVED ──(確認付款)──▶ PAID ──(mint 完成)──▶ MINTED
                 APPROVED ──(逾期或資格失效，admin 註銷)──▶ CANCELLED_UNPAID
mint 批次：  IN_PROGRESS ──▶ COMPLETED／ATTENTION_REQUIRED／FAILED（照 M1 意圖狀態）
```

- 「已付款、待送出」＝ `PAID` 且 `Settlements.mintBatchId` 為 null；「交付中」＝ `PAID` 且所在批次未完成。
- 鎖順序同 M7：bond → offering → 分配表 → 分配列／批次。確認付款、送 mint、註銷、mint 結果同步都先鎖 bond，所以彼此有先後。

### 3.2 資料（migration `1789000009000-AddSettlements`）

| 表 | 重點欄位 |
| --- | --- |
| `Allocations` | `status` CHECK 加 `PAID`、`MINTED`、`CANCELLED_UNPAID` |
| `AllocationBooks` | 加 `allowlistRemovalRounds`（第幾次註銷，用在 referenceId） |
| `MintBatches` | `allocationBookId`、`intentId`、`status`（`IN_PROGRESS`、`ATTENTION_REQUIRED`、`COMPLETED`、`FAILED`）、`allocationIds`（jsonb，送出時的分配）、`totalUnits`、`createdBy`、`completedAt` |
| `Settlements` | D1：`allocationId`（唯一）、`allocationBookId`、`investorId`、`amountDue`、`currency`、`paymentDueDate`、`amountReceived`、`receivedOn`、`paymentReference`、`confirmedBy`、`confirmedAt`、`mintBatchId`、`mintedAt` |
| `AllocationCancellations` | 只能新增：`allocationId`（唯一）、`allocationBookId`、`investorId`、`units`、`amountDue`、`currency`、`paymentDueDate`、`reason`、`cancelledBy`、`cancelledAt`、`custodyWalletId`、`allowlistIntentId`。資料庫 trigger 擋 UPDATE、DELETE |

- `AdminAction` 加 `CONFIRM_PAYMENTS`；`insert-default-permissions.ts`、初始 Super Admin 權限加上；既有環境用 `scripts/grant-admin-actions.ts` 指派。
- 新 entity 在 `database/all-entities.ts` 註冊。

### 3.3 服務（`core/offering/services/settlement-service.ts`）

- `confirmPayment(allocationId, { amountReceived, receivedOn, paymentReference }, adminId)`：D2、D3；建立 `Settlements`、分配 → `PAID`；bond `ALLOCATED` 時 → `SETTLING`（D4）。
- `sendMint(bookId, adminId)`：D5；allowlist 要 `COMPLETED`；沒有待送出的就拒絕。每 20 筆一個批次：建立 `MintBatches`、意圖 `SETTLEMENT_MINT`（subject `MINT_BATCH`）、`VaultRequests.cmtatCall(…, { action: 'BATCH_MINT', targets: [{ walletId, amount }] })`；commit 後送出。請求排在代幣的 `tokenQueueKey`，跟 allowlist 依序。
- `cancelUnpaid(allocationIds, reason, adminId)`：D7；同一張分配表；寫紀錄、送移出 allowlist 的意圖；最後檢查 D8。
- `syncMintBatch(intentId)`：`VAULT_EVENTS.INTENT_CHANGED`（type `SETTLEMENT_MINT`）與 listener cron 呼叫；D6；完成後檢查 D8。
- 移出 allowlist 的意圖（`ALLOCATION_ALLOWLIST_REMOVAL`）不回寫分配表：註銷紀錄顯示意圖狀態，例外由 admin 在畫面上的 `VaultRequestList` 處理。

### 3.4 GraphQL（草案）

| | 誰 | 說明 |
| --- | --- | --- |
| `AllocationLine` 加 `settlement`、`cancellation`、`overdue`、`deliveryStatus` | 發行方（自己的 bond）、admin | D10、D11 |
| `AllocationBook` 加 `settlementSummary`、`mintBatches`、`cancellations` | 發行方、admin | 合計、批次（含意圖 id，admin 看請求）、註銷紀錄 |
| `confirmAllocationPayment(allocationId, input)` | admin `CONFIRM_PAYMENTS` | D2、D3 |
| `sendSettlementMint(allocationBookId)` | admin `CONFIRM_PAYMENTS` | D5 |
| `cancelUnpaidAllocations(allocationIds, reason)` | admin `CONFIRM_PAYMENTS` | D7 |
| `InvestorAllocation` 加 `paymentConfirmedAt`、`deliveredAt`、`cancelledAt`、`cancellationReason` | 投資人自己 | D10 |

admin 清單沿用 `allocations(statuses: [APPROVED])`。

## 4. 開發流程

照 [DigiQuick 開發流程](digiquick-development-workflow.md) 第 6 節：

1. **開始前**：三個 repo `git fetch origin`，從 `origin/v2/develop` 開 `v2/feature/m8-bond-settlement`。
2. **api 先做**：
   1. migration、entity。
   2. 純邏輯與單元測試（`core/offering/models/settlement.ts`）：全額判斷、到帳日、逾期判斷、註銷條件、批次與 referenceId、`BATCH_MINT` body、bond 最終狀態判斷、投資人看到的狀態。
   3. 服務：確認付款、送 mint、mint 結果同步、逾期註銷與移出 allowlist、`ISSUED`／`CANCELLED`。
   4. DTO、resolver、權限；分配表與投資人視圖加交割資料。
   5. listener cron「Sync Settlement Mint」。
   6. 整合測試：Postgres（`ALLOCATION_IT_DATABASE_URL`）與 mock server（`CMTAT_IT_DATABASE_URL`＋`VAULT_IT_MOCKSERVER_DIR`），見第 5 節。
   7. `api.graphql` 只加這次的型別。
3. **admin**：新頁面 **Bond Settlement**（`/bondSettlement`）：已通過的分配表清單；交割視窗（合計、每位投資人的狀態與確認付款、送出 mint、逾期清單勾選註銷、mint 批次與移出 allowlist 的請求用 `VaultRequestList`）。用本機 API `yarn codegen`。
4. **app**：發行方分配視窗通過後加交割區塊與註銷紀錄；投資人的認購詳情與 My Subscriptions 顯示新的狀態。`yarn codegen`。
5. **每個 repo commit 前**：`yarn lint` 與 CI 的 build，前端 pre-commit 不可跳過。
6. **commit／push／開 PR**（使用者已要求）：三個 PR base 都是 `v2/develop`，說明互相連結、標明要一起合併；列出 migration、新的 `AdminAction`、環境變數（預期沒有）。
7. **不做**：合併 PR、推到 `develop`／`main`、打 tag、上正式環境。
8. 開發紀錄寫成 `digiquick-bond-cmtat-m8-dev-notes.md`。

## 5. 測試計畫

| 層 | 內容 |
| --- | --- |
| 單元 | 全額判斷（相等、少一分、多一分、格式錯誤）；到帳日不能晚於今天；逾期判斷（香港日期、當天不算逾期）；註銷條件（逾期或資格失效）；20 筆分批；referenceId 長度；`BATCH_MINT` body；bond 最終狀態（全 MINTED、混合、全註銷、還有未完成）；投資人狀態 |
| 整合（Postgres，冷錢包不設定） | 確認付款：金額不符、參考號空白、到帳日在未來、別的狀態、資格失效被擋；第一筆確認 → bond `SETTLING`、狀態紀錄；allowlist 未完成不能送 mint；送 mint 分批與 body；同一筆不會進兩個批次；意圖 `COMPLETED` → `MINTED`、最後一筆 → `ISSUED`；意圖 `FAILED` → 回到待送出、可再送；逾期清單；期限前不能註銷（資格有效時）；註銷 → `CANCELLED_UNPAID`、紀錄、移出 allowlist 的請求 body；紀錄不能改不能刪；全部註銷 → bond `CANCELLED`；付款＋註銷混合 → `ISSUED`；權限：發行方只看到自己的、投資人只看到自己的 |
| 整合（Postgres＋mock server） | 通過分配 → allowlist 完成 → 確認付款 → 送 mint → mock 上鏈餘額正確 → `ISSUED`；mint 被拒 → 例外佇列換 referenceId → 完成；mint 被拒並關閉 → 批次 `FAILED` → 再送成功；逾期註銷 → mock 上錢包移出 allowlist |
| 回歸 | 完整 `yarn test`（含 M1–M7）、三個 repo 的 build |

## 6. 風險與注意

- **重複發行**：分配只能在一個未失敗的批次裡；批次只在意圖 `FAILED`（請求確定沒成功）時釋放；`TIMEOUT`、`STATE_UNKNOWN` 不釋放（第 7.4 節）。
- **金額精度**：實收與應付都用 `Decimal` 比較，GraphQL 用字串。
- **註銷與付款同時發生**：都先鎖 bond，整合測試涵蓋「確認付款後不能註銷、註銷後不能確認付款」。
- **註銷紀錄不可改**：資料庫 trigger 擋，不只靠程式。
- **allowlist 移除與 mint 的順序**：都排在代幣的 `tokenQueueKey`，依建立順序送出。
