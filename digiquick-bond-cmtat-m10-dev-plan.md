# DigiQuick bond 冷錢包 CMTAT：M10 存續與到期開發流程

- 日期：2026-12-03
- 依據：[開發功能與工時估算](digiquick-bond-cmtat-dev-estimate.html) 的 M10、[整體改動說明](digiquick-bond-cmtat-vault-changes.md) 第 5、6、7.1、8、10 節、[串接指南 v0.7](digiquick-integration-guide-v0.7.md) 第 5、6、7.4、7.5、7.6、8 節、[M8 開發流程](digiquick-bond-cmtat-m8-dev-plan.md)（mint 批次）、[M9 開發流程](digiquick-bond-cmtat-m9-dev-plan.md)（登記冊、對帳、快照）
- 流程：[DigiQuick 開發流程](digiquick-development-workflow.md)（第 6 節 AI 規則）
- Repo：`digiquick-api`、`digiquick-app`、`digiquick-admin`
- 基準：`origin/v2/develop`（api `07cfe17`、app `f0f4d04`、admin `513502e`，已含 M9：三個 M9 PR 在 2026-12-03 合併）
- 狀態：已開 PR（[digiquick-api#62](https://github.com/DigitalAssetClearingServiceLimited/digiquick-api/pull/62)、[digiquick-app#138](https://github.com/DigitalAssetClearingServiceLimited/digiquick-app/pull/138)、[digiquick-admin#130](https://github.com/DigitalAssetClearingServiceLimited/digiquick-admin/pull/130)），等待審查與合併。使用者要求直接開發到開 PR，第 2 節的決定由 AI 照「建議」採用（沒有先問使用者），review 時可以改。結果見 [M10 開發紀錄](digiquick-bond-cmtat-m10-dev-notes.md)

M10 接在 M9 之後：bond `ISSUED` 之後的存續期間，DigiQuick 處理**轉讓**（`BURN_AND_MINT`）、**修改條款與合約資訊**（`SET_TERMS`、`SET_INFORMATION`）、**付息紀錄**；到期日 bond 進入 `MATURED`，本金付款確認後分批 **`BATCH_BURN`**，全部銷毀且對帳一致後 `REDEEMED`。每個會改鏈上狀態的操作都有核准流程。

估算 14 人天（後端 7、admin 3.5、APP 3.5）：

| 項目 | 估算 | 內容 |
| --- | --- | --- |
| 存續操作後端 | 4 | `BURN_AND_MINT` 轉讓與換錢包、`SET_TERMS`、`SET_INFORMATION`，各自附核准流程 |
| 到期與贖回後端 | 2 | 到期排程、本金付款確認後分批 `BATCH_BURN` |
| admin 存續操作頁 | 3.5 | 轉讓審核、條款變更、贖回 |
| APP 存續畫面 | 2.5 | 轉讓申請、付息與贖回紀錄 |
| 付息紀錄 | 2 | 只記錄與顯示；由誰計算待定（改動說明第 10 節） |

估算沒有涵蓋的：`MANAGE_LIFECYCLE` 權限（約 0.5 人天，同 M7–M9）。

## 1. 範圍

**做**：

- **轉讓**：投資人在 APP 申請把持倉轉給另一位 DigiQuick 機構投資人；admin 核准後送 `BURN_AND_MINT`（受讓人的託管錢包還不在 allowlist 時，先送 `SET_ALLOWLIST`）。完成時登記冊寫兩筆 `TRANSFER` 異動，然後對帳。
- **修改條款**（`SET_TERMS`）與**修改合約資訊**（`SET_INFORMATION`）：admin 提出、另一位 admin 核准（雙人覆核）後送出；完成時更新 bond 的條款名稱、條款檔、`onChainInformation`。新條款 PDF 在核准時才上傳冷錢包。
- **到期**：listener cron 在到期日（`BondAssets.repaymentDate`，香港日期）把 `ISSUED` 推進 `MATURED`；還在等核准的轉讓由系統退回。
- **贖回**：`MATURED` 後 admin 逐位持有人確認本金已付（只記錄金額，不計算），再分批（每批 20）送 `BATCH_BURN`；完成時寫 `REDEEM` 異動。登記冊歸零、沒有進行中的銷毀、對帳一致（鏈上 `totalSupply` = 0）→ `REDEEMED`。
- **付息紀錄**：admin 依 M9 的記錄日快照，記下每位持有人實付的利息（金額由付款代理提供），只能新增。
- 對外資料：admin 看全部；發行方看自己 bond 的轉讓、條款變更、付息、贖回；投資人看自己的轉讓（轉出與轉入）、付息、贖回。

**不做**：

- **換錢包**：DigiQuick 的每個冷錢包客戶只有一個託管錢包（`VaultWallets` 唯一鍵 `vaultClientId`＋`purpose`），沒有「另一個錢包」可換。等客戶能有多個託管錢包時再做（D3）。
- 利息、本金的計算（改動說明第 10 節待定）；`paymentDates`、`dayCount` 不結構化。
- 提領到外部地址、`SET_NAME`、`SET_SYMBOL`、`SET_TOKEN_ID`。
- 提前贖回、部分贖回（`earlyRedemption` 只是文字欄位）。
- email 通知（M11）。

## 2. 開發前的決定

使用者要求直接開發，以下全部照「建議」，在開發紀錄第 0 節列出，review 時可以改。

| # | 問題 | 決定（建議） | 為什麼 |
| --- | --- | --- | --- |
| D0 | **分支** | 三個 repo 從 `origin/v2/develop` 開 `v2/feature/m10-bond-lifecycle`；文件從 `docs/m9-bond-register` 開 `docs/m10-bond-lifecycle` | M9 已合併；文件 PR 疊在 M9 文件 PR 上 |
| D1 | **存續操作怎麼存** | 一張表 `LifecycleChanges`：`kind`（`TRANSFER`、`SET_TERMS`、`SET_INFORMATION`）、`status`（`PENDING_APPROVAL` → `IN_PROGRESS` → `COMPLETED`／`FAILED`；或 `REJECTED`、`WITHDRAWN`）、申請人、核准人、原因、對應的 intent 與各 kind 的欄位 | 三種操作的流程一樣（申請、核准、送冷錢包、結果）；一張表讓 admin 有一個待辦清單 |
| D2 | **轉讓誰申請、誰核准** | 轉出的投資人在 APP 申請：受讓人的**公司註冊號碼**、數量、原因（例如轉讓協議編號）。admin（`MANAGE_LIFECYCLE`）核准或退回（附說明）；核准前投資人可撤回。受讓人不需要在 DigiQuick 確認（admin 核對鏈外的轉讓文件） | 投資人之間看不到彼此（改動說明第 5 節），不能用清單選；註冊號碼是雙方鏈外已知的資料。查不到或不合格時只回「沒有符合資格的投資人」，不透露是哪一種 |
| D3 | **換錢包** | 不做（第 1 節） | 每個客戶只有一個託管錢包 |
| D4 | **轉讓的檢查** | 申請與核准時都檢查：bond 是 `ISSUED`；最新一次對帳沒有暫停、停用；轉出錢包沒有凍結；數量是正整數、是 `incrementUnits` 的倍數；可轉數量 = 登記冊持倉 − 最新對帳的部分凍結數量 − 同一錢包其他進行中或待核准的轉讓 ≥ 數量；轉出後剩 0 或 ≥ `minSubscriptionUnits`；受讓人轉入後 ≥ `minSubscriptionUnits`；受讓人仍合格（M6 的資格檢查）、有完成的託管錢包、不是自己 | 最低面額沿用認購的規則；凍結以最新對帳為準（M9 D8）；鏈上不保留數量（指南 §7.6），自己扣掉進行中的 |
| D5 | **受讓人的 allowlist** | 受讓人的錢包在這檔 bond 的登記冊有異動、或之前的轉讓已幫它加過 allowlist，就直接 `BURN_AND_MINT`；否則先送一個 `SET_ALLOWLIST`（true）的 intent，完成後才送 `BURN_AND_MINT` 的 intent（`status` 仍是 `IN_PROGRESS`，`step` 從 `ALLOWLIST` 變 `TRANSFER`） | `BURN_AND_MINT` 的 `to` 要在 allowlist（指南 §8；mock 會回 422）。同一個 intent 裡前一筆失敗後一筆仍會送，所以分成兩個 intent。DigiQuick 從不把有持倉過的錢包移出 allowlist |
| D6 | **轉讓的結果** | `BURN_AND_MINT` 的 intent `COMPLETED` → 同一個交易寫兩筆 `TRANSFER`（轉出 −、轉入 +，關聯 `lifecycleChangeId`），commit 後對帳（trigger `LIFECYCLE`）。intent `FAILED`（admin 關閉例外）→ 轉讓 `FAILED`，沒有任何移動，投資人可以重新申請。intent 設 `finalOnFailure`，失敗後不能重送 | 同 M8 mint：冷錢包帳記好才 `COMPLETED`；失敗後重送會造成重複轉讓 |
| D7 | **條款與合約資訊的核准** | admin（`MANAGE_LIFECYCLE`）提出：新條款名稱＋新條款 PDF（admin 自己上傳的檔案，檢查同 M4）、或新的合約資訊（≤ 2000 字）＋原因。**另一位** admin（`MANAGE_LIFECYCLE`）核准或退回；提出人可撤回。每檔 bond 同一種同時只能有一筆未結束。只在 `ISSUED` | 改動說明第 6 節：「條款變更核准」；條款改了會影響所有持有人，要雙人覆核 |
| D8 | **新條款怎麼上傳** | 核准時 main 先把 PDF 上傳冷錢包（`POST …/cmtat/terms-documents`，同步回 201），拿到文件 ID 才在交易裡核准並建立 `SET_TERMS` 的 intent。上傳失敗 → 核准失敗、留在 `PENDING_APPROVAL`，admin 可以再按 | M5 的條款上傳有租約與重試，是為了沒人在等的情況；這裡是 admin 當場操作，失敗就讓 admin 再試。上傳不冪等，回應遺失最多留下一份沒用的文件（同 M5） |
| D9 | **條款變更的結果** | `COMPLETED`：`SET_TERMS` 更新 `BondAssets.termsName`、`termsFileId`、`termsDocumentId`，並把新條款加進 bond 文件（`Terms: <名稱>`，給投資人看）；`SET_INFORMATION` 更新 `onChainInformation`。`FAILED` → 變更 `FAILED`，bond 不變 | DigiQuick 的 bond 資料要跟鏈上一致 |
| D10 | **到期** | listener cron（沿用 `VAULT_RECONCILE_CRON_TIME`，不加新環境變數）：`ISSUED` 且香港今天 ≥ `repaymentDate` → `MATURED`（`MATURITY_REACHED`，SYSTEM）。同一個交易把待核准的轉讓改成 `REJECTED`（「The bond matured.」）。進行中的轉讓照常完成。`repaymentDate` 是空的 bond 不會到期（log warn） | 改動說明第 6 節：進入條件「到期日」；到期後持有人固定，才能算贖回 |
| D11 | **贖回** | `MATURED` 後，admin（`MANAGE_LIFECYCLE`）逐個錢包確認本金已付：實付金額（2 位小數）、幣別（預設 bond 的發行幣別）、付款日（≤ 今天）、銀行參考號 → `Redemptions` 一列（`units` = 當時的登記冊持倉；同一 bond 同一錢包只能一列；錢包有進行中的轉讓時不行）。再按「送出銷毀」：已確認、還沒在批次裡的，每 20 個一批 `BATCH_BURN`（maker）；送出前檢查每個錢包的登記冊持倉仍等於 `units` | 改動說明第 6 節：`REDEEMED` 的條件是「本金付款確認」、請求是 `BATCH_BURN`；金額由誰計算未定，所以只記錄。持倉在確認後被對齊改掉的話，燒的數量就不對，送出前擋下 |
| D12 | **銷毀的結果** | 同 M8 mint 批次：`BurnBatches`（`IN_PROGRESS`、`ATTENTION_REQUIRED`、`COMPLETED`、`FAILED`），intent `finalOnFailure`。`COMPLETED` → 同一個交易每列寫一筆 `REDEEM`（−units，關聯 `redemptionId`），commit 後對帳。`FAILED` → 這批的贖回回到「待銷毀」，下次再送 | 跟 mint 一樣：失敗不能重送舊請求 |
| D13 | **`REDEEMED`** | 對帳 `MATCHED` 時（M9 D5 的同一個位置，在 bond 鎖裡）：bond 是 `MATURED`、登記冊合計 0、沒有進行中的銷毀批次、這次對帳後登記冊沒變、是最新一次對帳 → `REDEEMED`（`REDEMPTION_COMPLETED`，SYSTEM，附對帳 id） | 跟 `ISSUED` 同一套保證：三方都確認歸零才結束 |
| D14 | **付息紀錄** | admin（`MANAGE_LIFECYCLE`）選一份記錄日快照（M9），填付息日（≤ 今天）、幣別、付款參考號、備註，以及快照裡每位持有人的實付金額（≥ 0，2 位小數，可以是 0）→ `CouponPayments`＋`CouponPaymentLines`（持有人、錢包、快照數量、金額）。同一份快照只能記一次；只能新增（trigger）。`ISSUED`、`MATURED` 都可以記 | 估算：「只記錄與顯示；由誰計算待定」。用快照才知道付給誰；金額照付款代理的實付數字記 |
| D15 | **權限** | 新增 `AdminAction.MANAGE_LIFECYCLE`（核准／退回轉讓、提出／核准／退回／撤回條款與資訊變更、確認本金、送出銷毀、記錄付息）。看資料沿用 `VIEW_OFFERINGS`。同 M7–M9：migration 加 enum 值不指派，初始權限與 `scripts/grant-admin-actions.ts` 指派 | 改動說明第 5 節；會改鏈上狀態，要另外授權 |
| D16 | **發行方、投資人看到什麼** | 發行方（自己的 bond）：轉讓（雙方名稱、數量、狀態、時間）、條款與資訊變更、付息（每位持有人）、贖回（每位持有人）。投資人：自己轉出與轉入的轉讓（對方名稱）、自己的付息與贖回 | 改動說明第 5 節：發行方看逐筆投資人明細；投資人看自己的「付息與贖回紀錄」。轉讓的對方雙方鏈外已知 |

## 3. 設計

### 3.1 狀態

```
ISSUED ──到期日（cron）──▶ MATURED ──全部 BATCH_BURN 完成、對帳一致──▶ REDEEMED
  │  待核准的轉讓 → REJECTED（系統）
  └─ 存續期間：轉讓、條款、資訊（ISSUED → ISSUED，不改主狀態）

轉讓：PENDING_APPROVAL ──admin 核准──▶ IN_PROGRESS[ALLOWLIST?] ──▶ IN_PROGRESS[TRANSFER] ──▶ COMPLETED（TRANSFER 異動、對帳）
        ├─ 投資人撤回 → WITHDRAWN                                  └─▶ FAILED
        └─ admin 退回、到期 → REJECTED
條款／資訊：PENDING_APPROVAL ──另一位 admin 核准（條款先上傳）──▶ IN_PROGRESS ──▶ COMPLETED（更新 bond）／FAILED
贖回：確認本金（每個錢包）──▶ 送出銷毀（每批 20）──▶ BATCH_BURN COMPLETED（REDEEM 異動、對帳）／FAILED（回到待銷毀）
```

### 3.2 資料（migration `1789000011000-AddBondLifecycle`）

| 表 | 重點欄位 |
| --- | --- |
| `LifecycleChanges` | `assetId`、`kind`、`status`、`step`（轉讓：`ALLOWLIST`、`TRANSFER`）；轉讓：`fromInvestorId`、`fromWalletId`、`toInvestorId`、`toWalletId`、`units`、`allowlistIntentId`、`allowlistedAt`；條款：`termsName`、`termsFileId`、`termsDocumentId`；資訊：`information`；`intentId`；`reason`；申請人（`requestedByRole` ADMIN／INVESTOR、`requestedBy` 帳號）；`reviewedBy`、`reviewedAt`、`reviewNote`；`completedAt`、`failure` |
| `Redemptions` | `assetId`、持有人、`walletId`（唯一：`assetId`＋`walletId`）、`units`、`amountPaid`、`currency`、`paidOn`、`paymentReference`、`confirmedBy`、`confirmedAt`、`burnBatchId`、`burnedAt` |
| `BurnBatches` | `assetId`、`intentId`、`status`、`redemptionIds`、`totalUnits`、`createdBy`、`completedAt` |
| `CouponPayments` | `assetId`、`snapshotId`（唯一）、`recordDate`、`paymentDate`、`currency`、`paymentReference`、`note`、`totalAmount`、`recordedBy`；只能新增 |
| `CouponPaymentLines` | `couponPaymentId`、持有人、`walletId`、`units`、`amount`；只能新增 |
| `RegisterEntries`（改） | `kind` 加 `TRANSFER`（`lifecycleChangeId` 必填）、`REDEEM`（`redemptionId` 必填、`units` < 0）；CHECK 改寫 |

- `AdminAction` 加 `MANAGE_LIFECYCLE`；`insert-default-permissions.ts`、初始 Super Admin 權限加上。
- 不用補寫既有資料（M10 之前沒有存續操作）。

### 3.3 服務（新模組 `core/lifecycle/`）

- `TransferService`：申請、撤回、核准（allowlist → `BURN_AND_MINT`）、退回、intent 結果、寫 `TRANSFER`。
- `ContractChangeService`：條款、資訊的提出、核准（上傳條款）、退回、撤回、結果、更新 bond。
- `RedemptionService`：到期 cron、確認本金、送出銷毀、銷毀結果、寫 `REDEEM`。
- `CouponService`：記錄付息。
- `LifecycleViewService`：GraphQL 的回傳（admin／發行方／投資人）。
- `LifecycleCron`（listener）：到期、同步漏掉的 intent 事件。
- M9 `ReconciliationService`：`MATCHED` 時另外檢查 D13 的 `REDEEMED`；新的對帳觸發來源 `LIFECYCLE`。
- 純邏輯（`core/lifecycle/models/`）：轉讓的數量檢查、referenceId 與 body、狀態對應、本金與付息金額的格式、到期判斷。

### 3.4 GraphQL（草案）

| | 誰 | 說明 |
| --- | --- | --- |
| `bondLifecycles` | admin `VIEW_OFFERINGS` | `ISSUED`、`MATURED`、`REDEEMED` 的冷錢包 bond：到期日、待核准數、待確認／待銷毀的贖回數 |
| `bondLifecycle(assetId)` | admin `VIEW_OFFERINGS`；發行方（自己的） | 轉讓、條款與資訊變更、付息（含明細）、贖回（admin 另有每位持有人的待贖回清單）、銷毀批次、目前條款與資訊 |
| `myBondLifecycle` | 投資人 | 自己的轉讓（轉出、轉入）、付息、贖回 |
| `requestBondTransfer(assetId, toRegistrationNo, units, reason)`、`withdrawBondTransfer(id)` | 投資人 | D2 |
| `proposeBondTermsChange(assetId, termsName, termsFileId, reason)`、`proposeBondInformationChange(assetId, information, reason)` | admin `MANAGE_LIFECYCLE` | D7 |
| `approveLifecycleChange(id, note)`、`rejectLifecycleChange(id, note)`、`withdrawLifecycleChange(id)` | admin `MANAGE_LIFECYCLE` | D2、D7 |
| `confirmRedemptionPayment(input)`、`sendRedemptionBurn(assetId)` | admin `MANAGE_LIFECYCLE` | D11 |
| `recordCouponPayment(input)` | admin `MANAGE_LIFECYCLE` | D14 |

## 4. 開發流程

照 [DigiQuick 開發流程](digiquick-development-workflow.md) 第 6 節：

1. **開始前**：三個 repo `git fetch origin`，從 `origin/v2/develop` 開 `v2/feature/m10-bond-lifecycle`。
2. **api 先做**：
   1. migration、entity。
   2. 純邏輯與單元測試。
   3. 服務：轉讓、條款與資訊、到期與贖回、付息；M9 對帳加 `REDEEMED`。
   4. DTO、resolver、權限。
   5. listener cron「Bond Lifecycle」（到期、補漏掉的事件）。
   6. 整合測試：Postgres（假的 holders 來源，intent 結果直接寫）與 mock server（真的 `SET_ALLOWLIST`、`BURN_AND_MINT`、`SET_TERMS`、`SET_INFORMATION`、`BATCH_BURN`），見第 5 節。
   7. `api.graphql` 只加這次的型別。
3. **admin**：新頁面 **Bond Lifecycle**（`/bondLifecycle`）：bond 清單；每檔的視窗：待核准的轉讓（核准、退回）、條款與資訊變更（提出、核准、退回、撤回）、付息（從快照記錄）、贖回（確認本金、送出銷毀）、歷史。`yarn codegen`。
4. **app**：投資人 My Holdings 每檔加 **TRANSFER**（申請）與存續紀錄（轉讓、付息、贖回，可撤回待核准的轉讓）；發行方 bond 列表加 **LIFECYCLE**（轉讓、條款變更、付息、贖回）。`yarn codegen`。
5. **每個 repo commit 前**：`yarn lint` 與 CI 的 build，前端 pre-commit 不可跳過。
6. **commit／push／開 PR**（使用者已要求）：三個 PR base 都是 `v2/develop`，說明互相連結、標明要一起合併；列出 migration、新的 `AdminAction`；沒有新的環境變數。
7. **不做**：合併 PR、推到 `develop`／`main`、打 tag、上正式環境。
8. 開發紀錄寫成 `digiquick-bond-cmtat-m10-dev-notes.md`。

## 5. 測試計畫

| 層 | 內容 |
| --- | --- |
| 單元 | 轉讓的數量檢查（倍數、最低持有、可轉數量扣掉凍結與進行中、自己轉給自己）；referenceId 與 body；金額格式（本金、付息）；到期判斷（到期日當天、空的到期日）；intent 狀態對應 |
| 整合（Postgres，假的 holders 來源） | 轉讓：申請的檢查、查不到受讓人、撤回、退回、核准（需要 allowlist → 兩段；已在 allowlist → 一段）、完成寫兩筆 `TRANSFER` 並對帳一致、失敗不寫、凍結與暫停擋下、同一錢包進行中的數量；條款與資訊：雙人覆核（同一人不能核准）、上傳失敗留在待核准、完成更新 bond、同時只能一筆；到期：cron 推進 `MATURED`、待核准的轉讓被退回、到期後不能申請轉讓；贖回：確認本金的檢查、送出分批、完成寫 `REDEEM`、對帳一致 → `REDEEMED`、失敗回到待銷毀、持倉被改後不能送；付息：快照、金額檢查、只能一次、不能改刪；權限：發行方只看自己的、投資人只看自己的 |
| 整合（Postgres＋mock server） | 交割 → `ISSUED` → 轉讓給新投資人（`SET_ALLOWLIST` → `BURN_AND_MINT`）→ 對帳 `MATURED`；條款變更（上傳＋`SET_TERMS`）與資訊變更 → mock 的代幣資料更新；到期 → 確認本金 → `BATCH_BURN` → 對帳 → `REDEEMED`、`totalSupply` 0 |
| 回歸 | 完整 `yarn test`（含 M1–M9）、三個 repo 的 build |

## 6. 風險與注意

- **受讓人的 allowlist 判斷**是 DigiQuick 自己的紀錄（D5）。Aegis 若在後台把錢包移出 allowlist，`BURN_AND_MINT` 會被拒（422）進例外佇列，admin 關閉後轉讓 `FAILED`，投資人重新申請；反過來錢包已在 allowlist 而 DigiQuick 不知道時，`SET_ALLOWLIST` 會回 `CMTAT_STATE_UNCHANGED`（422），一樣進例外佇列。
- **註冊號碼查投資人**：可以用來猜某家公司是不是 DigiQuick 的投資人。回應不分「不存在」與「不合格」，並且只有已通過 KYC 的投資人能申請。
- **金額不計算**：本金與利息都是 admin 照付款代理的實付數字輸入，系統只檢查格式。由誰計算確定後再加。
- **到期日**是 `repaymentDate`（M4 的 bond 欄位）；沒有填的 bond 不會到期。
- **到期後的強制轉移**：Aegis 在 `MATURED` 之後做強制轉移時，對齊（M9）會改登記冊；已確認本金的錢包持倉變了，送出銷毀會被擋（D11），要 admin 另外處理。