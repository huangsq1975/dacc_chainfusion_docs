# DigiQuick bond 冷錢包 CMTAT：M7 分配開發流程

- 日期：2026-12-02
- 依據：[開發功能與工時估算](digiquick-bond-cmtat-dev-estimate.html) 的 M7、[整體改動說明](digiquick-bond-cmtat-vault-changes.md) 第 5、6、6.2、7.1、8 節、[串接指南 v0.7](digiquick-integration-guide-v0.7.md) 第 7.3 ⑪、8 節、[M6 開發流程](digiquick-bond-cmtat-m6-dev-plan.md)
- 流程：[DigiQuick 開發流程](digiquick-development-workflow.md)（第 6 節 AI 規則）
- Repo：`digiquick-api`、`digiquick-app`、`digiquick-admin`
- 基準：`origin/v2/develop`（api `2ba7a9f`、app `da28f42`、admin `9f0a448`，已含 M6：三個 M6 PR 在 2026-12-02 合併）
- 狀態：第 2 節的決定已確認（2026-12-02，全部照建議）。開發已完成並開 PR（api #59、app #135、admin #127），結果見 [M7 開發紀錄](digiquick-bond-cmtat-m7-dev-notes.md)

M7 接在 M6 的 `BOOK_CLOSED` 之後：發行方依認購簿擬分配表、送 admin 覆核；admin 通過後 bond 進入 `ALLOCATED`，把獲配投資人的託管錢包加進這檔代幣的 allowlist（`BATCH_SET_ALLOWLIST`），獲配投資人看到應付金額與付款期限。付款確認與 `BATCH_MINT` 是 M8。

估算 12.5 人天（後端 5、admin 2.5、APP 5）：

| 項目 | 估算 | 內容 |
| --- | --- | --- |
| 分配後端 | 5 | 草稿、送出鎖定、覆核通過或退回、版本與紀錄；檢查認購上限、整數單位、最低面額、發行量上限、資格有效；通過後送 `BATCH_SET_ALLOWLIST` |
| APP 發行方分配頁 | 4 | 擬分配表、送覆核、看退回原因和歷史 |
| admin 分配覆核 | 2.5 | 通過或退回並填原因 |
| APP 投資人分配結果 | 1 | 獲配數量、應付金額、付款期限 |

估算沒有涵蓋的：allowlist 請求的進度與例外處理畫面（admin 沿用 M5 的 `VaultRequestList`，約 0.5 人天）、`MANAGE_ALLOCATIONS` 權限的 migration（約 0.5 人天，同 M6 做法）。合計約 13.5 人天。

## 1. 範圍

**做**：

- bond 狀態 `BOOK_CLOSED` → `ALLOCATED`（改動說明第 6 節），以及分配表送出後、通過前發行方取消（`BOOK_CLOSED` → `CANCELLED`，M6 已有）時分配表一併取消。
- 分配表：發行方逐位投資人填分配數量（可以是 0），存草稿、送覆核；送出後鎖定。
- admin 覆核：通過或退回（填原因）；每次送出、通過、退回都留紀錄（版本、操作人、時間、原因、當時的分配內容）。
- 通過後：建立意圖，對獲配（數量 > 0）投資人的託管錢包送 `BATCH_SET_ALLOWLIST`（`allowlistStatus: true`，每批最多 20 個），結果照 M1 推進，被拒與失敗走 M1 例外佇列。
- 對外資料：發行方看自己 bond 的分配表與歷史；admin 看全部；投資人在通過後看自己的分配結果（獲配數量、應付金額、付款期限，或未獲配）。

**不做**（之後的里程碑）：

- 付款確認、`Settlement`、`BATCH_MINT`、`SETTLING`、逾期註銷與移出 allowlist（M8）。
- email 通知（分配結果、退回、付款提醒，M11）；權限管理頁調整（M11）。
- 投資人自己的外部地址加進 allowlist（提領時才需要，之後的里程碑）。
- 自動分配演算法（按比例等）：只提供「依認購量填入」的輔助，數量由發行方決定（D3）。

## 2. 開發前的決定

2026-12-02 使用者確認：D0–D11 全部照下表「建議」。

| # | 問題 | 決定（照建議） | 為什麼 |
| --- | --- | --- | --- |
| D0 | **分支基準**：M6 還沒合併，M7 要用 M6 的表和服務 | 三個 repo 從 M6 分支開 `v2/feature/m7-bond-allocation`。M6 合併後 rebase 到 `origin/v2/develop` 再開 PR（base `v2/develop`）；M6 review 再改時跟著 rebase。**結果**：開始寫程式前 M6 已合併，三個分支直接從 `origin/v2/develop` 開 | 流程要求從 `v2/develop` 開分支，但 M7 離不開 M6；先開 PR 會把 M6 的 commit 一起帶進 diff，review 不好看 |
| D1 | **付款期限**怎麼定 | 用 M6 `Offering.settlementDate`（交割日）當付款期限，香港時間當天結束；M7 不另設欄位 | 交割日是發行方在 M6 定的條件，投資人認購時就看得到；另設期限要多一個欄位與檢查。M8 若要分開，再加欄位 |
| D2 | **應付金額**的算法與進位 | 獲配數量 ÷ 10^decimals × 每單位面額 × 發行價 %（同 M6 預估），**每筆分配四捨五入到小數 2 位**（幣別最小單位），通過時寫進分配列，之後不重算 | 正式金額要固定下來給 M8 對帳；USDSN27 的例子（201,000 × 1 × 99.875%）剛好是 200,748.75，不受進位影響 |
| D3 | **每筆分配的檢查**（第 6.2 節） | 0，或「≥ 最低認購量、(數量 − 最低量) 可被遞增單位整除」；不超過該投資人的認購數量；合計不超過發行量上限；可以低於上限（認購不足或發行方少發） | 跟 M6 認購數量用同一套規則；0 代表未獲配 |
| D4 | **投資人資格**什麼時候檢查 | 送出覆核與 admin 通過時都檢查：獲配 > 0 的投資人要符合 M6 D5（KYC、資格未過期），且託管錢包已建立。不符合的擋下並列出原因；發行方可以改成 0 | 第 6.2 節「投資人資格仍有效」；通過到送 allowlist 中間資格失效的情況由 M8 處理 |
| D5 | **覆核**幾個人 | 一位有 `MANAGE_ALLOCATIONS` 的 admin 通過或退回；不要求兩人 | 第 6.2 節寫的是 admin 覆核；bond 資料的雙人覆核（M4）是因為要部署上鏈，分配之後還有付款確認把關 |
| D6 | **權限** | 新增 `AdminAction.MANAGE_ALLOCATIONS`（migration 加 enum 值，同 M6，不在 migration 內指派給角色）。admin 看分配沿用 `VIEW_OFFERINGS`；通過、退回要 `MANAGE_ALLOCATIONS` | 第 5 節已列 `MANAGE_ALLOCATIONS` |
| D7 | **bond 進入 `ALLOCATED` 的時機** | admin 通過的同一個交易內進入 `ALLOCATED`，並建立 allowlist 意圖；allowlist 的進度另外記在分配表（`allowlistStatus`），M8 的 mint 要等它完成 | 第 6 節表格：通過即 `ALLOCATED`、冷錢包請求是 `BATCH_SET_ALLOWLIST`。等 allowlist 完成才 `ALLOCATED` 的話，Aegis 審核期間發行方與投資人都看不到結果 |
| D8 | **通過之後能不能改** | 不能。通過後分配表定案；之後的變動只有 M8 的付款與逾期註銷 | 第 6.2 節：通過後進入交割 |
| D9 | **取消** | 分配表草稿或送出覆核中，發行方仍可以取消 bond（M6 D7），分配表一併標成 `CANCELLED`；通過後（`ALLOCATED`）不能取消 | 第 6 節：分配確定前可以取消 |
| D10 | **投資人看到什麼、什麼時候看到** | 通過之後才看得到：獲配 > 0 顯示「已分配、待付款」、獲配數量、應付金額與幣別、付款期限、allowlist 是否完成；獲配 0 顯示「未獲配」。草稿與覆核中只顯示「分配中」 | 第 6 節：付款確認前投資人看到「已分配、待付款」；草稿可能被退回修改，不能先給投資人看 |
| D11 | **草稿的預設值與輔助** | 截止後第一次打開分配頁時，每筆 `ACTIVE` 認購一列、數量預設 0；APP 提供「依認購量填入」按鈕（合計超過上限時提示，不自動按比例） | 分配是發行方的決定（第 6.2 節）；按比例的取捨（尾數、最低量）要發行方自己決定 |

## 3. 設計

### 3.1 狀態

```
bond:          BOOK_CLOSED ──(admin 通過分配表)──▶ ALLOCATED
分配表：        DRAFT ──(發行方送出)──▶ SUBMITTED ──(admin 通過)──▶ APPROVED
                 ▲                         │
                 └──────(admin 退回)────────┘
               DRAFT／SUBMITTED ──(發行方取消 bond)──▶ CANCELLED
allowlist：    NOT_STARTED ──(通過)──▶ IN_PROGRESS ──▶ COMPLETED／ATTENTION_REQUIRED／FAILED（照 M1 意圖狀態）
```

- bond 狀態仍只由 `BondIssuanceService` 寫，每次變更有 `BondIssuanceStatusLog`（event `ALLOCATION_APPROVED`，actor admin）。
- 分配表的版本：每次送出 +1；退回後再送是下一版。
- 鎖順序：bond → offering → 分配表（跟 M6 的 bond → offering 一致）。送出、通過、退回、取消都先鎖這幾列，所以「取消 bond」和「通過分配表」一定有先後。

### 3.2 資料（migration `1789000008000-AddAllocations`）

| 表 | 重點欄位 |
| --- | --- |
| `AllocationBooks` | 每個 offering 一列：`offeringId`（唯一）、`status`（`DRAFT`、`SUBMITTED`、`APPROVED`、`CANCELLED`，CHECK）、`version`、`submittedAt`／`submittedBy`、`approvedAt`／`approvedBy`、`allowlistIntentId`、`allowlistStatus`、`allowlistAttempt`、`createdBy`、`updatedBy` |
| `Allocations` | 每位投資人一列：`allocationBookId`、`subscriptionId`（唯一）、`investorId`、`units`（numeric 字串，代幣最小單位）、`status`（`DRAFT`、`SUBMITTED`、`APPROVED`；M8 再加 `PAID`、`MINTED`、`CANCELLED_UNPAID`，改動說明第 8 節）、`amountDue`、`currency`、`paymentDueDate`（通過時寫入，D1、D2）、`custodyWalletId`（通過時記下送 allowlist 的錢包） |
| `AllocationReviews` | 只新增不刪改：`allocationBookId`、`version`、`action`（`SUBMITTED`、`APPROVED`、`RETURNED`、`CANCELLED`）、`actorRole`／`actorId`、`reason`、`lines`（jsonb：當時每位投資人的認購量與分配量）、`totalUnits`、時間 |

- `AdminAction` 加 `MANAGE_ALLOCATIONS`（同 M6：`ALTER TYPE … ADD VALUE IF NOT EXISTS`，新值不在同一個 migration 指派；新資料庫的初始權限 `evaluate-service` 加上）。
- 所有新 entity 在 `database/all-entities.ts` 註冊。

### 3.3 分配規則（全部在後端檢查，前端只做提示）

存草稿（`saveAllocationDraft`）：

1. bond 是 `BOOK_CLOSED`、offering `CLOSED`、分配表是 `DRAFT`（沒有就建立，每筆 `ACTIVE` 認購一列、數量 0）。
2. 只能填這個 offering 的 `ACTIVE` 認購；每筆數量符合 D3 的單筆規則、不超過該筆認購量。
3. 草稿允許合計超過上限（發行方還在調），送出時才擋。

送出覆核（`submitAllocation`）：D3 全部（含合計 ≤ 發行量上限、合計 > 0）、D4 資格與託管錢包；`version + 1`、列狀態 `SUBMITTED`、寫 `AllocationReviews`（`SUBMITTED`＋快照）。

admin 通過（`approveAllocation`）：分配表 `SUBMITTED`、bond `BOOK_CLOSED`；重新檢查 D3、D4（送出後資格可能過期）；算 `amountDue`、`paymentDueDate`、記 `custodyWalletId`；bond → `ALLOCATED`；建立 allowlist 意圖；寫 `AllocationReviews`（`APPROVED`）。全部在同一個交易內，allowlist 請求在 commit 後送出（M1 `createIntent(…, transaction)`）。

admin 退回（`returnAllocation(reason)`）：原因必填；分配表回到 `DRAFT`、列狀態回 `DRAFT`、數量保留讓發行方修改；寫 `AllocationReviews`（`RETURNED`＋原因）。

### 3.4 allowlist（指南 §7.3 ⑪、§8）

- 意圖 `ALLOCATION_ALLOWLIST`，subject `ALLOCATION_BOOK`；請求用 M1 `VaultRequests.cmtatCall(發行方 clientId, cmtatTokenId, …)`，`action: BATCH_SET_ALLOWLIST`、`allowlistStatus: true`、`targets: [{ walletId: <投資人託管錢包> }]`，每批最多 20 個。M1 依 `tokenQueueKey` 一筆有結果才送下一筆。
- referenceId：`dq-alloc-<bookId>-a<attempt>-allow-<批次>`（`assertReferenceId` 的 64 字元內）。通過後版本不會再變，所以用 `allowlistAttempt` 區分重新送出（`AllocationBooks` 加這個欄位，從 1 開始）。
- 結果從 M1 的 `vault.intent-changed` 進來，同步到 `AllocationBooks.allowlistStatus`（先鎖分配表再從資料庫重算，事件重複不影響）。listener 加 cron 補處理漏掉的事件（同 M5 做法，只在冷錢包設定存在時註冊）。
- 被拒、失敗：M1 例外佇列，admin 在分配覆核頁的請求清單（M5 的 `VaultRequestList`）換 referenceId 重送或關閉。關閉後 `allowlistStatus = FAILED`，提供「重新送 allowlist」（新的 attempt，只送還沒在鏈上 allowlist 的錢包；用 `GET …/holders?type=INVESTOR_CUSTODY` 查）。
- 冷錢包沒設定時：意圖照樣建立，不送出（M1 的行為）。

### 3.5 權限與對外資料（改動說明第 5 節）

- **發行方**（自己公司的 bond）：分配表（每位投資人：公司名稱、認購量、分配量、預估應付金額）、合計與上限、檢查結果、版本與覆核歷史（含退回原因）、allowlist 進度。
- **admin**：`VIEW_OFFERINGS` 看全部分配表與歷史、allowlist 請求；`MANAGE_ALLOCATIONS` 才能通過、退回、重新送 allowlist。
- **投資人**：只看自己的那一列，且只在 `APPROVED` 後（D10）；看不到其他投資人的分配與合計。M6 的 `BondOffering` 加 `myAllocation`。
- 被分配的投資人在 offering 截止後仍看得到該 bond（M6：有認購紀錄就看得到），不另放寬。

### 3.6 GraphQL（草案）

| | 誰 | 說明 |
| --- | --- | --- |
| `BondAsset.allocation`、`Offering.allocation` | 發行方（自己的 bond）、admin `VIEW_OFFERINGS` | 分配表、每列、檢查結果、歷史、allowlist 進度 |
| `saveAllocationDraft(assetId, lines: [{ subscriptionId, units }])` | 發行方 | 第 3.3 節 |
| `submitAllocation(assetId)` | 發行方 | 送出覆核 |
| `approveAllocation(allocationBookId)`、`returnAllocation(allocationBookId, reason)` | admin `MANAGE_ALLOCATIONS` | 覆核 |
| `restartAllocationAllowlist(allocationBookId)` | admin `MANAGE_ALLOCATIONS` | 只限 `allowlistStatus = FAILED` |
| `allocations(statuses, offset, limit)` | admin `VIEW_OFFERINGS` | 覆核清單（預設 `SUBMITTED`） |
| `BondOffering.myAllocation`、`BondSubscription.allocation` | 投資人 | D10 |

## 4. 開發流程

照 [DigiQuick 開發流程](digiquick-development-workflow.md) 第 6 節：

1. **開始前**：三個 repo `git fetch origin`，從 `origin/v2/develop` 開 `v2/feature/m7-bond-allocation`（D0：M6 已合併）。
2. **api 先做**（約 5 人天）：
   1. migration、entity；分配放在 `core/offering/` 底下（改動說明第 9 節：`core/offering/` 包含認購、分配、交割），新檔案用 `allocation-*` 命名。
   2. 純邏輯與單元測試：分配數量規則（D3）、合計與上限、應付金額與進位（D2）、付款期限（D1）、狀態轉移、referenceId 與分批。
   3. 服務：草稿、送出、通過（含 bond 狀態與 allowlist 意圖）、退回、取消時一併處理、allowlist 結果同步與重新送出。
   4. DTO、resolver、權限；`BondOffering.myAllocation`。
   5. listener cron 註冊（allowlist 同步）。
   6. 整合測試（Postgres＋mock server，`ALLOCATION_IT_DATABASE_URL`＋`VAULT_IT_MOCKSERVER_DIR`）：見第 5 節。
   7. `api.graphql` 只加這次的型別（從產生的 schema 複製）。
3. **admin**（約 2.5＋0.5 人天）：分配覆核清單（預設送出中）、覆核視窗（每位投資人的認購與分配、合計對上限、檢查結果、歷史；通過、退回並填原因）、allowlist 請求（`VaultRequestList`）與重新送出。用本機 API `yarn codegen`，不手改 `utils/hooks/types.ts`。
4. **app**（約 5 人天）：
   - 發行方：bond 列表在 `BOOK_CLOSED` 顯示「分配」按鈕 → 分配頁（每位投資人一列可輸入、依認購量填入、合計與上限、即時檢查提示、存草稿、送覆核；送出後唯讀；退回原因與歷史；通過後看應付金額與 allowlist 進度）。
   - 投資人：認購列表與詳情加分配結果（D10）；`/investor/subscriptions` 加一欄。
   - `yarn codegen`。
5. **每個 repo commit 前**：`yarn lint` 與 CI 的 build（api：`yarn build main`、`yarn build listener`；app／admin：`yarn build`），前端 pre-commit 的 `eslint --max-warnings 0` 不可跳過。
6. **commit／push／開 PR 只在使用者要求時做**：三個 PR base 都是 `v2/develop`，說明互相連結、標明要一起合併；列出 migration `1789000008000-AddAllocations`、新的 `AdminAction`、環境變數（預期沒有）。
7. **不做**：合併 PR、推到 `develop`／`main`、打 tag、上正式環境。
8. 開發紀錄寫成 `digiquick-bond-cmtat-m7-dev-notes.md`（格式同 M1–M5），review 修正逐輪補上。

## 5. 測試計畫

| 層 | 內容 |
| --- | --- |
| 單元 | 單筆規則（0、低於最低量、遞增不整除、超過認購量、非整數、負數）；合計上限；應付金額（decimals 0 與 >0、進位到 2 位）；付款期限（香港日期）；分配表狀態轉移；referenceId 長度；20 個一批的分批 |
| 整合（Postgres＋mock server） | 截止前不能分配；草稿 → 送出 → 退回（原因必填、歷史有快照）→ 修改 → 再送（版本 +1）→ 通過 → bond `ALLOCATED`、應付金額與期限寫入；通過後送 `BATCH_SET_ALLOWLIST`（檢查 body、只有獲配 > 0 的錢包、超過 20 位分兩批依序送）→ allowlist `COMPLETED`、mock 鏈上已 allowlist；送出後資格過期 → 通過被擋；合計超過上限不能送出；送出中取消 bond → 分配表 `CANCELLED`、不能再通過；通過與取消同時發生只有一個成功；allowlist 被拒 → 例外佇列重送 → 完成；被拒並關閉 → `FAILED` → 重新送只補沒在鏈上的；漏掉事件由 cron 補上；權限：發行方看不到別家、投資人在通過前看不到、只看到自己的那一列 |
| 本機 HTTP | 用簽好的 token 打 GraphQL：發行方、別家發行方、投資人（獲配／未獲配／沒認購）、admin（有／沒有 `MANAGE_ALLOCATIONS`、只有 `VIEW_OFFERINGS`） |
| 回歸 | 完整 `yarn test`（含 M1–M6 整合測試，mock server 的部分用 Node 18）、三個 repo 的 build |
| 端對端 | 本機 api＋app＋admin＋mock server（headless Chrome）：截止 → 發行方擬分配、送出 → admin 退回 → 發行方修改再送 → admin 通過 → 投資人看到結果、admin 看到 allowlist 完成 |

## 6. 風險與注意

- **金額精度**：數量與金額不用 JavaScript `number`；`numeric` ↔ `Decimal`，GraphQL 用字串。
- **通過與取消的競態**：都先鎖 bond（第 3.1 節），整合測試涵蓋同時發生。
- **allowlist 與 mint 的順序**：M8 的 `BATCH_MINT` 對還沒 allowlist 的錢包會失敗（`CMTAT_TARGET_NOT_ALLOWLISTED`）；M8 送 mint 前要確認 `allowlistStatus = COMPLETED`。
- **資格在通過後失效**：M7 不處理（不自動移出 allowlist）；改動說明第 7.1 節「投資人資格失效時關閉」留給 M8 或之後。
- **資料外洩**：投資人只拿到自己的那一列；整合測試涵蓋「投資人拿不到其他人的分配與合計」。
