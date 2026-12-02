# DigiQuick bond 冷錢包 CMTAT：M7 分配開發紀錄

- 日期：2026-12-02
- 依據：[M7 開發流程](digiquick-bond-cmtat-m7-dev-plan.md)（決定 D0–D11）、[整體改動說明](digiquick-bond-cmtat-vault-changes.md) 第 5、6、6.2、7.1、8 節、[串接指南 v0.7](digiquick-integration-guide-v0.7.md) 第 7.3 ⑪、8 節
- 流程：[DigiQuick 開發流程](digiquick-development-workflow.md)
- Repo：`digiquick-api`、`digiquick-app`、`digiquick-admin`
- 分支：三個 repo 都是 `v2/feature/m7-bond-allocation`，從 `origin/v2/develop` 開（api `2ba7a9f`、app `da28f42`、admin `9f0a448`，已含 M6）
- Commit：api `ca6f52e feat: bond allocation with review and allowlist (M7)`、app `7189218 feat: bond allocation for issuers and investors (M7)`、admin `7c8d10c feat: bond allocation review for operations (M7)`
- PR：[digiquick-api#59](https://github.com/DigitalAssetClearingServiceLimited/digiquick-api/pull/59)、[digiquick-app#135](https://github.com/DigitalAssetClearingServiceLimited/digiquick-app/pull/135)、[digiquick-admin#127](https://github.com/DigitalAssetClearingServiceLimited/digiquick-admin/pull/127)，base 都是 `v2/develop`，說明互相連結（三個要一起合併）
- 狀態：已開 PR，等待 review 與合併；lint、build、完整測試通過（第 3 節），畫面沒有在瀏覽器實際操作過

M7 估算 12.5 人天，加上估算沒涵蓋的約 1 人天：

| 項目 | 估算 | 結果 |
| --- | --- | --- |
| 分配後端 | 5 | 完成 |
| APP 發行方分配頁 | 4 | 完成（分配視窗，從 bond 列表打開） |
| admin 分配覆核 | 2.5 | 完成（新頁面 Bond Allocations） |
| APP 投資人分配結果 | 1 | 完成（認購詳情與 My Subscriptions） |
| allowlist 進度與例外處理畫面（估算外） | 0.5 | 完成，沿用 M5 的 `VaultRequestList` |
| `MANAGE_ALLOCATIONS` 權限 migration（估算外） | 0.5 | 完成 |

## 0. 決定

開發前 D0–D11 全部照建議（見開發流程第 2 節）。D0 的結果：開始寫程式前 M6 已合併，三個分支直接從 `origin/v2/develop` 開，不用 rebase。

開發時另外決定、沒有問使用者的（都可以在 review 時改）：

| 問題 | 做法 | 為什麼 |
| --- | --- | --- |
| 分配放在哪個模組 | 放進現有的 `OfferingModule`（main、listener 共用），沒有另開模組 | 取消 bond（M6 `OfferingService.cancel`）要同時取消分配表，兩邊要共用同一組 repo 與鎖的順序 |
| allowlist 送出後的重送 | 例外佇列的重送與關閉沿用 M1；分配表只在 allowlist `FAILED` 時提供「重新送出」 | 跟 M5 的「重新開始」一樣：先處理例外，再開新的一輪 |
| 整合測試怎麼拆 | (a) 只要 Postgres 的 `core/offering/test/allocation.integration.spec.ts`（冷錢包不設定，請求留在佇列，檢查送出的內容）；(b) 對 mock server 的 allowlist 情境加進 M5 的 `core/cmtat/test/cmtat-setup.integration.spec.ts` | allowlist 需要真的 CMTAT 代幣與 `ALLOWLIST` 角色，M5 的測試已經會把 bond 做到 `READY`；另寫一份要複製約 400 行準備程式 |
| 通過前的應付金額 | 發行方與 admin 的分配表在通過前就顯示「會是多少」（即時計算），通過時才寫進分配列，之後不重算（D2） | 覆核時看得到金額；投資人在通過前看不到（D10） |

## 1. digiquick-api

### 資料（migration `1789000008000-AddAllocations`）

- `AdminAction` 加 `MANAGE_ALLOCATIONS`（`ALTER TYPE … ADD VALUE IF NOT EXISTS`，不在 migration 指派給角色；初始化的 Super Admin 清單有加）。
- `AllocationBooks`：每個 offering 一張分配表（`offeringId` 唯一）。`status`（`DRAFT`、`SUBMITTED`、`APPROVED`、`CANCELLED`）、`version`（每次送出 +1）、送出與通過的時間和人、`allowlistStatus`（`NOT_STARTED`、`IN_PROGRESS`、`ATTENTION_REQUIRED`、`COMPLETED`、`FAILED`）、`allowlistAttempt`、`allowlistIntentId`（FK `BusinessIntents`）。
- `Allocations`：每筆 `ACTIVE` 認購一列（`subscriptionId` 唯一）。`units`（numeric，CHECK ≥ 0 且是整數）、`status`、通過時寫入的 `amountDue`、`currency`、`paymentDueDate`、`custodyWalletId`。
- `AllocationReviews`：每次送出、通過、退回、取消一列：版本、動作、操作人角色與 ID、原因、當時每一列的認購量與分配量（jsonb）、合計。

### 程式

```
core/offering/
  models/allocation.ts           純邏輯：狀態、數量規則（D3）、合計與上限、應付金額（D2）、付款期限（D1）、
                                 投資人看到的狀態（D10）、referenceId、BATCH_SET_ALLOWLIST body、20 個一批
  repositories/allocation.repo.ts
  services/allocation-service.ts       草稿、送出、通過、退回、allowlist 同步與重新送出（main、listener 共用）
  services/allocation-view-service.ts  發行方與 admin 看到的分配表（main）
  services/cron-allocation-allowlist-sync.ts  listener cron
  dto/allocation.ts、resolvers/allocation.resolver.ts
```

改到的既有程式：`OfferingService.cancel` 一併取消草稿或送出中的分配表並留紀錄（D9）；`OfferingViewService` 給投資人加 `myAllocation`、`BondSubscription.allocation`；`Offering.allocation`（發行方自己的 bond 與有 `VIEW_OFFERINGS` 的 admin）。

### 流程

- **鎖的順序**跟 M6 一樣：bond → offering → 分配表。取消 bond 也是這個順序，所以通過和取消不會同時成功（整合測試涵蓋）。
- **第一次存草稿**時建立分配表，每筆 `ACTIVE` 認購一列、數量 0（D11）。之前查詢 `Offering.allocation` 會回一張還沒存的預設表（`id` 為 null）。offering 沒有截止時不能分配。
- **存草稿**：每一列單獨檢查（0，或 ≥ 最低量且符合遞增，且 ≤ 認購量）；合計超過上限可以存，送出時才擋。
- **送出**與**通過**都檢查：每列數量、合計 ≤ 上限、至少分配給一位投資人；分配 > 0 的投資人要符合 M6 D5（KYC、資格未過期）且有已完成的託管錢包（D4）。不符合時回傳每一條原因；分配表的 `errors` 欄位也即時列出。
- **通過**（一個交易）：每列寫入應付金額（四捨五入到 2 位）、幣別、付款期限（`settlementDate`）、託管錢包；bond `BOOK_CLOSED → ALLOCATED`（事件 `ALLOCATION_APPROVED`，操作人 ADMIN）；建立意圖 `ALLOCATION_ALLOWLIST`（subject `ALLOCATION_BOOK`），每 20 個錢包一筆 `BATCH_SET_ALLOWLIST`，commit 後才送出。
- **退回**：原因必填（≤ 500 字），分配表回到 `DRAFT`，數量保留給發行方改。
- **allowlist 進度**：意圖狀態有變時（`VAULT_EVENTS.INTENT_CHANGED`）抄到分配表；listener cron「Sync Allocation Allowlist」補漏掉的事件（沿用 `VAULT_RECONCILE_CRON_TIME`，只在設定了 `AEGIS_VAULT_API_BASE_URL` 時註冊）。舊一輪的意圖不會影響分配表。
- **重新送出**（`FAILED` 之後）：先用 `GET …/cmtat/tokens/{id}/holders?type=INVESTOR_CUSTODY&walletIds=…` 問冷錢包哪些錢包還沒在 allowlist，只送那些（新一輪 `a2`）；全部都在時直接 `COMPLETED`，不送請求。
- referenceId：`dq-alloc-<分配表 id>-a<第幾輪>-allow-<第幾批>`；例外佇列重送時由 M1 加 `-r1`。請求排在代幣的 `tokenQueueKey`，之後 M8 的 mint 也在同一個佇列。

### GraphQL

| 操作 | 誰 |
| --- | --- |
| `saveAllocationDraft(assetId, input)`、`submitAllocation(assetId)` | 發行方（自己的 bond） |
| `allocations(statuses, offset, limit)` | admin，`VIEW_OFFERINGS`；最早送出的排前面 |
| `approveAllocation(allocationBookId)`、`returnAllocation(allocationBookId, reason)`、`restartAllocationAllowlist(allocationBookId)` | admin，`MANAGE_ALLOCATIONS` |
| `Offering.allocation` | 發行方（自己的 bond）、admin（`VIEW_OFFERINGS`） |
| `BondOffering.myAllocation`、`BondSubscription.allocation` | 投資人自己的：截止後到通過前 `PENDING`；通過後 `ALLOCATED`（數量、應付金額、期限、allowlist 是否完成）或 `NOT_ALLOCATED`；bond 取消後 null |

`api.graphql` 只加了這次的型別與欄位（200 行）。注意：repo 裡的 `api.graphql` 本來就跟程式產生的版本不同步（例如 `AssetTypeId` 少了 `ACCOUNTS_RECEIVABLE` 等值、型別順序不同），這次沒有動。

## 2. 前端

### digiquick-admin

- 側欄 ASSET 下新增 **Bond Allocations**（`/bondAllocation`），預設顯示送出中的分配表，可依狀態篩選、從 API 分頁。
- 覆核視窗：條件、合計對認購與上限、每位投資人的認購與分配、通過前的應付金額、檢查結果（有問題時不能按 APPROVE）、歷史（含退回原因）；APPROVE、RETURN（填原因）。通過後顯示 allowlist 狀態、這一輪的請求（`VaultRequestList`，可重送或關閉）、`FAILED` 時「SEND ALLOWLIST AGAIN」。
- 新 hook：`useAllocations`、`useApproveAllocation`、`useReturnAllocation`、`useRestartAllocationAllowlist`。

### digiquick-app

- 發行方：bond 列表在截止後（`BOOK_CLOSED`、`ALLOCATED`）除了 BOOK 之外多一個 **ALLOCATION** 按鈕。視窗內每位投資人一列可輸入、「FILL WITH SUBSCRIBED QUANTITIES」（D11）、即時檢查提示（跟 API 同一套規則）、合計與上限、SAVE DRAFT、SUBMIT FOR REVIEW（要先存檔、沒有錯誤才能送）；退回時顯示原因；送出後唯讀；歷史。
- 投資人：認購詳情的「Your subscription」下顯示分配結果（D10）；My Subscriptions 加 Allocation、Amount Due 兩欄。
- `OfferingFragment` 加 `allocation`、`BondOfferingFragment` 加 `myAllocation`、`BondSubscriptionFragment` 加 `allocation`。

兩個前端的 `utils/hooks/types.ts` 都是用本機 API 跑 codegen（暫時的 config 指向 `http://localhost:4077/graphql`，沒有改 `codegen.yml`），再跑 prettier；diff 只有新增 187 行。

## 3. 驗證

| 項目 | 結果 |
| --- | --- |
| api 完整 `yarn test`（所有整合測試的資料庫都設定） | 299 tests 全過：Node 16 跑 252 個，mock server 的三組用 Node 18 跑 47 個。M6 時是 272 個，新增 27 個 |
| 單元測試 `core/offering/models/allocation.spec.ts` | 14 個：單筆規則、合計與上限、應付金額與進位（USDSN27 的 201,000 × 99.875% = 200,748.75）、付款期限、投資人看到的狀態、referenceId 長度、20 個一批 |
| 分配整合測試（Postgres，`core/offering/test/allocation.integration.spec.ts`） | 9 個：截止前不能分配、別家發行方不能動；草稿預設 0、單筆規則、超過上限可存不可送、可低於上限；資格過期與沒有託管錢包擋送出（改成 0 就可以）；送出 → 退回（原因必填）→ 再送（版本 2）→ 通過：bond `ALLOCATED`、狀態紀錄、應付金額、期限、錢包、歷史快照、送出的 `BATCH_SET_ALLOWLIST` body 與路徑；通過後不能改、不能退回、不能取消 bond；投資人通過前 `PENDING`、通過後獲配／未獲配；意圖完成後 allowlist `COMPLETED`；送出後資格過期擋通過；取消 bond 時分配表 `CANCELLED`；通過與取消同時發生只有一個成功（三輪）；allowlist `FAILED` 後冷錢包沒設定不能重送；admin 清單分頁 |
| allowlist 整合測試（Postgres + mock server，加在 `core/cmtat/test`） | 4 個：通過後 mock 把 A、B 的託管錢包加進 allowlist（C 分配 0 不加），分配表跟著 `COMPLETED`；被拒 → `ATTENTION_REQUIRED` → 例外佇列換 referenceId 重送 → `COMPLETED`；被拒並關閉 → `FAILED` → 重新送出只送 B、C（A 事先已在 allowlist）；全部已在 allowlist 時重新送出直接 `COMPLETED`。M5 原本的 13 個照常通過 |
| M6 認購整合測試 | 通過（`OfferingService`、`OfferingViewService` 多了一個參數） |
| `yarn build main`、`yarn build listener`、`tsc --noEmit`、eslint | 通過（eslint 只有整合測試的 non-null assertion warning，跟之前一樣） |
| 本機啟動 main、listener（Node 16，暫存資料庫） | main：migration 執行、新型別出現在 schema；listener：模組都能建立，指向本機 mock server 時「Sync Allocation Allowlist」照排程查 `AllocationBooks` |
| admin、app：`yarn lint`、`yarn build`、`eslint --max-warnings 0`、prettier | 通過 |
| 前端的 GraphQL 操作對新 schema 檢查 | app 44 個全對；admin 58 個中 57 個對，1 個是既有問題（見第 5 節） |
| 畫面 | **沒有**在瀏覽器實際操作；開發流程第 5 節的 headless Chrome 端對端與「用簽好的 token 打 GraphQL 測權限」沒有做 |

整合測試的執行方式（資料庫名稱必須以 `_it` 結尾；mock server 那組要用 Node 18）：

```bash
cd digiquick-api
ALLOCATION_IT_DATABASE_URL=postgres://<user>:<password>@127.0.0.1:5432/digiquick_allocation_it \
yarn test core/offering/test/allocation

CMTAT_IT_DATABASE_URL=postgres://<user>:<password>@127.0.0.1:5432/digiquick_cmtat_it \
VAULT_IT_MOCKSERVER_DIR=../mockserver \
yarn test core/cmtat/test
```

本機另外建了 `digiquick_allocation_it`（整合測試用，保留）；啟動 main、listener 用的暫存資料庫 `digiquick_m7_local` 已刪除。沒有動到本機的 `digiquick`。

## 4. 上線

- 資料庫 migration：`1789000008000-AddAllocations`（三張新表、`AdminAction` 加一個值），啟動時自動執行。
- 沒有新的環境變數。allowlist cron 沿用 M1 的 `VAULT_RECONCILE_CRON_TIME`。
- 新權限 `MANAGE_ALLOCATIONS`：既有環境在 migration 之後用 `scripts/grant-admin-actions.ts` 指派（見第 6 節第一輪與 api README 的 Deployment notes），之後相關 admin 要登出再登入。新建的資料庫由初始權限帶入。
- 三個 PR 要一起合併、一起部署：api 先上時前端沒有分配畫面，但不會壞；前端先上會因為 schema 沒有新欄位而查詢失敗。

## 5. 待決定與後續

- [ ] 沒做的測試：headless Chrome 端對端、用簽好的 token 測各角色權限、超過 20 位投資人分兩批的整合測試（分批只有單元測試）。
- [ ] 通過與取消同時發生的測試三輪都是取消先拿到鎖（通過要先讀分配表再上鎖），兩種結果的檢查都寫了，但「通過先成功」那一邊實際沒有跑到。
- [ ] admin 既有問題（不是這次的改動）：`useUpdateAssetTimeInterval` 的 `$startsAt`、`$endsAt` 宣告成 `String`，schema 要 `DateTime!`，GraphQL 檢查會擋。
- [ ] `api.graphql` 跟程式產生的版本本來就不同步（第 1 節），要不要整份重產另外決定。
- [ ] M8：送 `BATCH_MINT` 前要確認 `allowlistStatus = COMPLETED`；資格在通過後失效的處理（開發流程第 6 節）。

## 6. Review 修正

### 第一輪（2026-12-02）

reviewer 審查 api `ca6f52e`、app `7189218`、admin `7c8d10c`，提出三個問題，暫緩合併。第一個已在本機 PostgreSQL 重現。修正在 api `b6602a3`、app `af69486`、admin `4911eaa`，已 push，三個 PR 說明已更新（加上「Review 修正（第一輪）」；api PR 的 migration 段落改成部署時要執行的指派指令）。

| 問題 | 原因 | 修正 |
| --- | --- | --- |
| 阻擋：舊的覆核畫面可以核准新版分配。第 1 版退回、發行方修改後送出第 2 版，停在第 1 版的畫面按「通過」，第 2 版被標為 `APPROVED` 並建立 allowlist 意圖 | `approveAllocation`、`returnAllocation` 只帶分配表 id，API 只檢查狀態是 `SUBMITTED`；退回再送出後狀態又是 `SUBMITTED` | 兩個 mutation 加必填參數 `version: Int!`（畫面上看到的版本）。`AllocationService.approve`、`returnToIssuer` 在鎖住分配表之後比對 `book.version`，不同就拒絕（「The allocation is now version 2, not the version 1 you reviewed; refresh and review it again.」），什麼都不改。admin 覆核視窗送出 `book.version`，被拒時重新載入清單；按鈕顯示版本（`APPROVE v2`、`RETURN v2 TO ISSUER`） |
| 既有環境缺少授權步驟：migration 加了 `MANAGE_ALLOCATIONS`，但沒有可執行的指派方式，admin 權限頁只能看 | migration 不能在同一個交易內使用新的 enum 值，而 TypeORM 預設把所有待跑的 migration 放在同一個交易（main 啟動時 `migrationsRun: true`），所以另開一個指派用的 migration 也會失敗 | 新增 `scripts/grant-admin-actions.ts`：`yarn run-script scripts/grant-admin-actions.ts [--dry-run] "<權限名稱>" <ACTION>...`。冪等（已有的不重複加），權限名稱或 action 錯誤、或資料庫還沒跑 migration 時給清楚的錯誤。api README 的 Deployment notes 寫上 M6＋M7 的指派指令（Super Admin：`VIEW_OFFERINGS MANAGE_OFFERINGS MANAGE_ALLOCATIONS`；Executor、Viewer：`VIEW_OFFERINGS`，跟新資料庫的初始權限一致），並提醒 admin 要登出再登入（token 續期是重簽舊 payload，不會讀到新權限）。`insert-default-permissions.ts` 補上 M6、M7 的 action。兩個 migration 的註解改成指向這個 script。admin 覆核視窗：沒有 `MANAGE_ALLOCATIONS` 的 admin 只能看，並顯示說明（`me` 查詢加上 `permission.actions`） |
| 發行方看不到 allowlist 進度：app 已取得 `allowlistStatus`，分配視窗沒有顯示（M7 計畫第 4 點「通過後看應付金額與 allowlist 進度」） | 漏做 | app 分配視窗在通過後顯示 Allowlist 區塊：狀態標籤（顏色與 admin 相同）、每個狀態給發行方的說明（需要處理時註明由 DigiQuick 處理、發行方不用動作）、涵蓋的獲配投資人數、REFRESH（重新載入 bond 列表） |

驗證：

- 分配整合測試（Postgres）：「退回再送出」那個測試加上舊畫面情境：第 2 版送出後用版本 1 通過、退回都被拒，bond 仍是 `BOOK_CLOSED`、分配表仍是 `SUBMITTED` v2、沒有 allowlist 意圖；再用版本 2 通過成功。把版本檢查拿掉時這個測試失敗（`Received promise resolved instead of rejected`），恢復後通過。另新增 1 個測試：指派 script 的核心函式只加缺少的 action、第二次不重複、不存在的權限與 action 拒絕。分配整合測試共 10 個全過。
- allowlist 整合測試（Postgres + mock server，`core/cmtat/test`）17 個全過（呼叫改成帶版本）。
- 本機啟動 main（Node 16、暫存資料庫 `digiquick_m7_local`，用完已刪除）：schema 的兩個 mutation 多了 `version: Int!`；用本機簽的 admin token 打 GraphQL：只有 `VIEW_OFFERINGS` → `Permission error.`；有 `MANAGE_ALLOCATIONS` → 通過權限、回 `Allocation not found.`；不帶 `version` → GraphQL 驗證錯誤。指派 script 實際執行兩次：第一次加上、第二次 `added nothing`；對本機 `digiquick` 只跑 `--dry-run`（資料庫還沒跑 M6、M7 migration，正確回報要先跑 migration），沒有改動。
- `api.graphql` 只改這兩個 mutation（從產生的 schema 複製）；app、admin 的 `utils/hooks/types.ts` 用本機 API 重新 codegen，差異各只有兩行 `version`。app、admin 改動的 GraphQL 操作對新 schema 檢查全對。
- api：`yarn lint`、`yarn build main`、`yarn build listener` 通過；`yarn test`（Node 16）通過。用 Node 26 跑時 `sign-up.integration`、`file-download.controller` 兩個既有測試會失敗，Node 16 正常，跟這次改動無關。
- app、admin：`yarn lint`（只有既有的 `lib/format.ts` warning）、`yarn build`、prettier 通過。畫面仍沒有在瀏覽器實際操作。

上線補充：這一輪沒有新的 migration、沒有新的環境變數。`approveAllocation`、`returnAllocation` 的參數變了，三個 PR 仍要一起合併、一起部署。

