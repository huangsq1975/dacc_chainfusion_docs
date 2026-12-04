# DigiQuick bond 冷錢包 CMTAT：M8 交割與逾期註銷開發紀錄

- 日期：2026-12-03
- 依據：[M8 開發流程](digiquick-bond-cmtat-m8-dev-plan.md)（決定 D0–D12）、[整體改動說明](digiquick-bond-cmtat-vault-changes.md) 第 5、6、6.3、7.1、7.4、8 節、[串接指南 v0.7](digiquick-integration-guide-v0.7.md) 第 4、5、7.3 ⑪⑫、8 節
- 流程：[DigiQuick 開發流程](digiquick-development-workflow.md)
- Repo：`digiquick-api`、`digiquick-app`、`digiquick-admin`
- 分支：三個 repo 都是 `v2/feature/m8-bond-settlement`，從 `origin/v2/develop` 開（api `1e65e2c`、app `4447e24`、admin `8ccdd40`，已含 M7）
- Commit：api `3db953f feat: bond settlement and cancellation of unpaid allocations (M8)`、app `c9fe59d feat: bond settlement for issuers and investors (M8)`、admin `12e6b4a feat: bond settlement for operations (M8)`；review 第一輪修正 api `19a0379`（第 6 節）
- PR：[digiquick-api#60](https://github.com/DigitalAssetClearingServiceLimited/digiquick-api/pull/60)、[digiquick-app#136](https://github.com/DigitalAssetClearingServiceLimited/digiquick-app/pull/136)、[digiquick-admin#128](https://github.com/DigitalAssetClearingServiceLimited/digiquick-admin/pull/128)，base 都是 `v2/develop`，說明互相連結（三個要一起合併）
- 狀態：已開 PR；review 第一輪的兩個問題已修正並 push（第 6 節），等待重新審查與合併；lint、build、完整測試通過，畫面沒有在瀏覽器實際操作過

M8 估算 12.5 人天，加上估算沒涵蓋的約 0.5 人天：

| 項目 | 估算 | 結果 |
| --- | --- | --- |
| 交割後端 | 4 | 完成 |
| 逾期註銷後端 | 2 | 完成 |
| admin 付款確認與逾期清單 | 3.5 | 完成（新頁面 Bond Settlement） |
| APP 交割畫面 | 3 | 完成（發行方分配視窗的交割區塊、投資人的分配資訊） |
| `CONFIRM_PAYMENTS` 權限 migration（估算外） | 0.5 | 完成 |

## 0. 決定

使用者要求直接開發到開 PR，D0–D12 由 AI 照開發流程第 2 節的「建議」採用，**沒有先問使用者**，review 時可以改。

開發時另外決定、沒有問使用者的：

| 問題 | 做法 | 為什麼 |
| --- | --- | --- |
| 交割放在哪個模組 | 放進現有的 `OfferingModule`，新檔案 `settlement-*` | 跟 M7 分配共用 repo 與鎖的順序（bond → offering → 分配表） |
| mint 批次與請求的關係 | 一個 `MintBatch` 一個意圖、一個 `BATCH_MINT` 請求（最多 20 筆） | 意圖 `FAILED` 時就確定整批沒有 mint，可以安全釋放；一個意圖多個請求時，部分成功的情況要另外處理 |
| 移出 allowlist 的進度放哪 | 不回寫分配表；註銷紀錄記意圖 id，畫面顯示意圖狀態，例外在 admin 的 `VaultRequestList` 處理 | 註銷紀錄只能新增不能改；移出 allowlist 失敗不影響 bond 狀態 |
| 實收金額的格式 | 存成 2 位小數（`299625` → `299625.00`） | 跟應付金額一致，顯示時不會一筆有小數一筆沒有 |
| 發行方看得到銀行參考號 | 看得到 | D11：發行方看得到付款狀態逐筆明細 |
| admin 畫面的位置 | 新頁面 Bond Settlement，清單沿用 `allocations(statuses: [APPROVED])` | 分配覆核（M7）和交割是不同的工作、不同的權限 |

## 1. digiquick-api

### 資料（migration `1789000009000-AddSettlements`）

- `AdminAction` 加 `CONFIRM_PAYMENTS`（不在 migration 指派；初始權限、`insert-default-permissions.ts` 有加；既有環境用 `scripts/grant-admin-actions.ts`，README Deployment notes 已更新）。
- `Allocations.status` 的 CHECK 加 `PAID`、`MINTED`、`CANCELLED_UNPAID`；`AllocationBooks` 加 `allowlistRemovalRounds`。
- `Settlements`：每筆分配一列（`allocationId` 唯一）；應付、實收（CHECK 實收 = 應付）、到帳日、銀行參考號、確認人與時間、`mintBatchId`、`mintedAt`。
- `MintBatches`：分配表、意圖、狀態、送出時的分配 id（jsonb，批次失敗釋放後仍保留）、合計數量。
- `AllocationCancellations`：投資人、原分配量、應付金額、期限、原因、執行的 admin、時間、託管錢包、移出 allowlist 的意圖。trigger `TRG_AllocationCancellations_insert_only` 擋 UPDATE、DELETE。
- 函式用 `CREATE OR REPLACE FUNCTION`：TypeORM 的 `dropSchema` 不會刪函式，整合測試第二次重建資料庫時 `CREATE FUNCTION` 會失敗。

### 程式

```
core/offering/
  models/settlement.ts               純邏輯：全額判斷、到帳日、逾期、註銷條件、BATCH_MINT 與移出 allowlist 的 body、
                                     referenceId、20 筆一批、批次狀態、bond 最終狀態、投資人與發行方看到的狀態、合計
  repositories/settlement.repo.ts
  services/settlement-service.ts     確認付款、送 mint、mint 結果同步、逾期註銷、ISSUED／CANCELLED（main、listener 共用）
  services/cron-settlement-mint-sync.ts  listener cron「Sync Settlement Mint」
  resolvers/settlement.resolver.ts
```

改到的既有程式：

- `BondIssuanceStatus` 狀態圖加 `ALLOCATED → CANCELLED`（只有全部註銷時由 `SettlementService` 使用；發行方的取消仍只接受 `OPEN_FOR_SUBSCRIPTION`、`BOOK_CLOSED`）。
- `AllocationViewService`：通過後的分配表加交割資料；應付金額改看分配表是否通過（列狀態變成 `PAID`、`MINTED` 後仍顯示定案的金額）。
- `OfferingViewService.investorAllocation`：投資人的交割狀態與時間。
- `AllocationService.restartAllowlist`：不再把已註銷的錢包加回 allowlist。

### 流程

- **確認付款**：鎖 bond → offering → 分配表；這筆是 `APPROVED`、獲配 > 0、還沒有 `Settlements`；實收等於應付（`Decimal` 比較）、到帳日 ≤ 今天（香港）、參考號 1–100 字；投資人資格（M6 D5）有效。寫 `Settlements`、分配 → `PAID`；bond 是 `ALLOCATED` 時 → `SETTLING`（`PAYMENT_CONFIRMED`，ADMIN）。
- **送 mint**：allowlist `COMPLETED`；取「`PAID` 且沒有批次」的分配，每 20 筆建立 `MintBatch` 與意圖 `SETTLEMENT_MINT`（subject `MINT_BATCH`），請求 `BATCH_MINT`、`targets: [{ walletId, amount }]`、referenceId `dq-mint-<批次 id>`，commit 後送出。
- **mint 結果**：`VAULT_EVENTS.INTENT_CHANGED` 與 cron 呼叫 `syncMintBatch`。`COMPLETED` → 分配 `MINTED`、記交付時間；`FAILED` → 批次 `FAILED`、分配的 `mintBatchId` 清空（回到待送出）；已結束的批次不再改。
- **註銷**：原因 1–500 字；所選分配要同一張分配表；allowlist `COMPLETED`；每筆要逾期（付款期限 < 今天，香港），或期限前投資人資格已失效。`allowlistRemovalRounds + 1`、意圖 `ALLOCATION_ALLOWLIST_REMOVAL`，每 20 個錢包一筆 `BATCH_SET_ALLOWLIST`（`false`），referenceId `dq-alloc-<分配表 id>-rm<第幾次>-<批>`；寫紀錄、分配 → `CANCELLED_UNPAID`。
- **bond 最終狀態**：每次 mint 完成或註銷後檢查：全部 `MINTED`／`CANCELLED_UNPAID` 且至少一筆 `MINTED` → `ISSUED`（`SETTLEMENT_COMPLETED`）；全部註銷 → `CANCELLED`（`ALL_ALLOCATIONS_CANCELLED`）。

### GraphQL

| 操作 | 誰 |
| --- | --- |
| `confirmAllocationPayment(allocationId, input: { amountReceived, receivedOn, paymentReference })` | admin，`CONFIRM_PAYMENTS` |
| `sendSettlementMint(allocationBookId)` | admin，`CONFIRM_PAYMENTS` |
| `cancelUnpaidAllocations(allocationIds, reason)` | admin，`CONFIRM_PAYMENTS` |
| `AllocationLine.settlement`、`cancellation`、`deliveryStatus`、`overdue`；`AllocationBook.settlementSummary`、`mintBatches`、`cancellations` | 發行方（自己的 bond）、admin（`VIEW_OFFERINGS`） |
| `InvestorAllocation.status`（加 `PAID`、`DELIVERING`、`DELIVERED`、`CANCELLED_UNPAID`）、`paymentConfirmedAt`、`deliveredAt`、`cancelledAt`、`cancellationReason` | 投資人自己的 |

`api.graphql` 只加了這次的型別與欄位（160 行），用 graphql-js 確認跟程式產生的定義相同。

## 2. 前端

### digiquick-admin

- 側欄 ASSET 下新增 **Bond Settlement**（`/bondSettlement`）：已通過的分配表、allowlist 狀態、各狀態筆數、待處理（逾期、待 mint）。
- 交割視窗：每位獲配投資人的狀態與逾期標記、付款與交付紀錄；CONFIRM PAYMENT…（實收預填應付金額、到帳日、參考號）；SEND MINT (n)；勾選後 CANCEL SELECTED… 填原因；mint 批次與移出 allowlist 的請求（`VaultRequestList`）；沒有 `CONFIRM_PAYMENTS` 時只能看並顯示說明。
- 新 hook：`useConfirmAllocationPayment`、`useSendSettlementMint`、`useCancelUnpaidAllocations`。

### digiquick-app

- 發行方：分配視窗通過後加「Settlement」區塊（合計、每位投資人的狀態、付款確認與交付時間、註銷紀錄）。
- 投資人：認購詳情的分配資訊加狀態、付款確認、交付、註銷時間與原因；My Subscriptions 的 Allocation 欄顯示狀態。

兩個前端的 `utils/hooks/types.ts` 都用本機 API 跑 codegen（暫時 config 指向 `http://localhost:4078/graphql`，沒有改 `codegen.yml`），再跑 prettier，只有新增（各 141 行）。app 的 codegen 會順便改寫 `possibleTypes.ts`，只有格式差異，已還原。

## 3. 驗證

| 項目 | 結果 |
| --- | --- |
| api 完整 `yarn test --runInBand`（所有整合測試接本機 Postgres） | Node 16：26 個 suite、254 個測試全過；Node 18（mock server 那組 5 個 suite）：74 個測試全過 |
| 單元測試 `core/offering/models/settlement.spec.ts` | 全額（相等、少一分、多一分、格式錯誤）、到帳日（未來、不存在的日期）、參考號、逾期（當天不算）、註銷條件、body、referenceId 長度、20 筆分批、批次狀態、bond 最終狀態、投資人狀態、合計 |
| 交割整合測試（Postgres，`core/offering/test/settlement.integration.spec.ts`） | 8 個：付款規則與 `SETTLING`、DB CHECK 擋部分付款；資格失效擋確認、可提前註銷、全部註銷 → bond `CANCELLED`；allowlist 未完成不能 mint、批次與 body、同一筆不進兩批、`MINTED` → `ISSUED`、重複事件不變；mint `FAILED` 釋放、cron 補事件、結束的批次不再改、再送新批次；逾期註銷的紀錄與移出 allowlist 的 body、trigger 擋改刪、已註銷不能付款或再註銷、付款＋註銷混合 → `ISSUED`；allowlist 未完成不能註銷、跨 bond 不能一起註銷；同時確認付款與註銷只有一個成功（三輪）；通過前不能交割 |
| mock server 整合測試（加在 `core/cmtat/test`） | 3 個：付款 → mint → mock 上餘額各 200,000 → `ISSUED`；mint 被拒並關閉 → 批次 `FAILED`、餘額 0 → 再送被拒 → 換 referenceId 重送 → 完成、只交付一次；逾期註銷 → mock 上錢包移出 allowlist、另一位交付後 `ISSUED`。M5、M7 原本的 17 個照常通過 |
| M6、M7 整合測試 | 通過（投資人分配的 `toEqual` 加上四個新欄位） |
| `yarn lint`、`yarn build main`、`yarn build listener`、`tsc --noEmit` | 通過；eslint 只有整合測試的 non-null assertion warning（跟之前一樣） |
| 本機啟動 main（Node 16，暫存資料庫 `digiquick_m8_local`） | migration 執行到 `AddSettlements1789000009000`、schema 有新型別。第一次啟動在空資料庫上寄初始 Super Admin 信時，Mailgun placeholder key 回 401 讓程序結束（既有行為，跟這次無關）；第二次啟動正常 |
| 用本機簽的 token 打 GraphQL | 三個 mutation：只有 `VIEW_OFFERINGS`、只有 `MANAGE_ALLOCATIONS` 的 admin 與發行方 → `Permission error.`；有 `CONFIRM_PAYMENTS` → 通過權限、回 `Allocation not found.`；沒有 token → `Unauthorized` |
| admin、app：`yarn lint`、`yarn build`、pre-commit 的 `eslint --max-warnings 0`、prettier | 通過（lint 只有既有的 `lib/format.ts` warning） |
| 前端的 GraphQL 操作對新 schema 檢查 | app 44 個全對；admin 61 個中 60 個對，1 個是 M7 記錄過的既有問題（`useUpdateAssetTimeInterval`） |
| 畫面 | **沒有**在瀏覽器實際操作 |

整合測試的執行方式（資料庫名稱必須以 `_it` 結尾；mock server 那組要用 Node 18）：

```bash
cd digiquick-api
SETTLEMENT_IT_DATABASE_URL=postgres://<user>:<password>@127.0.0.1:5432/digiquick_settlement_it \
yarn test core/offering/test/settlement

CMTAT_IT_DATABASE_URL=postgres://<user>:<password>@127.0.0.1:5432/digiquick_cmtat_it \
VAULT_IT_MOCKSERVER_DIR=../mockserver \
yarn test core/cmtat/test
```

本機另外建了 `digiquick_settlement_it`（整合測試用，保留）；啟動 main 用的暫存資料庫 `digiquick_m8_local` 已刪除。沒有動到本機的 `digiquick`。

## 4. 上線

- 資料庫 migration：`1789000009000-AddSettlements`（三張新表、一個 trigger、`Allocations.status` 的 CHECK、`AllocationBooks` 一欄、`BusinessIntents.finalOnFailure` 一欄（review 第一輪加入）、`AdminAction` 一個值），啟動時自動執行。
- 新權限 `CONFIRM_PAYMENTS`：既有環境在 migration 之後執行 `yarn run-script scripts/grant-admin-actions.ts "Super Admin" CONFIRM_PAYMENTS`，相關 admin 登出再登入；其他角色由營運決定。
- 沒有新的環境變數。mint cron 沿用 `VAULT_RECONCILE_CRON_TIME`，只在設定了 `AEGIS_VAULT_API_BASE_URL` 時註冊。
- 三個 PR 要一起合併、一起部署。

## 5. 待決定與後續

- [ ] D0–D12 是 AI 照建議採用的，請 review 時確認，特別是：D5 mint 不自動送（要不要加「每天固定時間自動送」）、D8 全部註銷時 bond 進入 `CANCELLED`、D12 不提供撤銷付款確認。
- [ ] 沒做的測試：headless Chrome 端對端、超過 20 筆分兩批的整合測試（只有單元測試）。
- [ ] 同時確認付款與註銷的測試三輪都只驗證「只有一個成功、資料一致」，哪一邊先拿到鎖沒有控制。
- [ ] 三方對帳（DigiQuick、冷錢包 holders、鏈上）在 M9；`ISSUED` 目前只看 DigiQuick 的分配狀態。
- [ ] 付款提醒、逾期註銷、已交付的 email 在 M11。
- [ ] admin 例外佇列對已關閉為 `FAILED` 的 mint 請求仍顯示重送按鈕（按下由 API 拒絕並顯示訊息）；要不要隱藏另外決定。
- [ ] 既有問題（不是這次的改動）：admin `useUpdateAssetTimeInterval` 的變數型別（M7 已記錄）；main 第一次在空資料庫啟動時 Mailgun 失敗會讓程序結束。

## 6. Review 修正

### 第一輪（2026-12-03）

reviewer 審查 api `3db953f`、app `c9fe59d`、admin `12e6b4a`，重現兩個問題，三個 PR 暫緩合併。兩個都在本機重現。修正只在 api `19a0379`，已 push；api PR 說明加上「Review 修正（第一輪）」並留言回覆。app、admin 不用改（GraphQL schema 沒變）。

| 問題 | 原因 | 修正 |
| --- | --- | --- |
| P1 同一筆分配可能重複鑄幣：mint 被拒、admin 關閉例外 → 批次 `FAILED`、分配回到待送出；之後原請求仍可以重送（mock 接受），跟下一批同時交付 | D6 依賴「意圖 `FAILED` 就確定沒有 mint」，但 M1 的 `retry` 只看請求本身的狀態，不看意圖；新 referenceId 的重送會掛回同一個意圖，讓它回到 `IN_PROGRESS`，而批次已結束、不再同步 | `BusinessIntents` 加 `finalOnFailure`（預設 `false`，其他意圖不受影響），mint 意圖設為 `true`。這種意圖一旦 `FAILED`：`retry`（新舊 referenceId）拒絕（「… has failed and was closed; it cannot be resent.」）、Aegis 最終狀態觸發的自動重送不建立、`appendRequests` 拒絕、`recomputeIntents` 不再改它的狀態。鎖的順序同 `recomputeIntents`（請求 → 意圖）。要再交付只能從交割頁開新批次 |
| P2 無效到帳日中斷付款確認：`2026-13-01` 拋 `RangeError`，沒有回傳欄位錯誤 | `isCalendarDate` 先 `new Date(...).toISOString()`；不存在的月份或日期是 Invalid Date，`toISOString()` 會拋錯（`2026-02-30` 會進位成 3 月，所以原本的測試沒抓到） | `isCalendarDate` 先檢查 `getTime()` 不是 `NaN`。M6 發行條件交割日（`offering.ts`，已在 `v2/develop`）是同樣寫法，改成共用這個函式 |

驗證：

- P2：用修正前的程式跑重現測試得到 `RangeError: Invalid time value`，修正後回 `Received date must be a date (YYYY-MM-DD).`。單元測試加上 `2026-13-01`、`2026-00-10`、`2026-12-32`、`2026-12-00`（到帳日）與 `2027-13-01`、`2027-00-10`（交割日）。
- P1：交割整合測試（Postgres）新增 1 個：被拒 → 關閉例外 → 批次 `FAILED` → 新、舊 referenceId 重送都被拒、意圖仍 `FAILED`（`finalOnFailure = true`）、請求只有 1 筆 → 新批次完成 → `ISSUED`、批次 `FAILED`、`COMPLETED`。暫時拿掉檢查時這個測試失敗（重送被接受，`supersededById: 3`），恢復後通過。mock server 的 M8 測試（mint 被拒並關閉）也加上：對 mock 重送被拒、請求只有 1 筆，最後餘額 200,000（只交付一次）。交割整合測試共 9 個全過。
- 完整測試：Node 16 28 個 suite、279 個測試通過（mock server 那 3 個 suite 跳過）；Node 18 mock server 的 3 個 suite、50 個測試通過。
- `yarn lint`、`yarn build main`、`yarn build listener` 通過。

上線補充：migration 仍是 `1789000009000-AddSettlements`（還沒上線，直接加一欄），沒有新的環境變數，GraphQL schema 沒變。三個 PR 仍要一起合併、一起部署。
