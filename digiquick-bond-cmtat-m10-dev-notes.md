# DigiQuick bond 冷錢包 CMTAT：M10 存續與到期開發紀錄

- 日期：2026-12-03
- 依據：[M10 開發流程](digiquick-bond-cmtat-m10-dev-plan.md)（決定 D0–D16）、[整體改動說明](digiquick-bond-cmtat-vault-changes.md) 第 5、6、7.1、8、10 節、[串接指南 v0.7](digiquick-integration-guide-v0.7.md) 第 5、6、7.4、7.5、7.6、8 節
- 流程：[DigiQuick 開發流程](digiquick-development-workflow.md)
- Repo：`digiquick-api`、`digiquick-app`、`digiquick-admin`
- 分支：三個 repo 都是 `v2/feature/m10-bond-lifecycle`，從 `origin/v2/develop` 開（api `07cfe17`、app `f0f4d04`、admin `513502e`，已含 M9）
- Commit：api `1297383 feat: bond lifecycle — transfers, terms/information changes, maturity, redemption, coupons (M10)`、app `2612180 feat: bond transfers for investors and lifecycle for issuers (M10)`、admin `f95502e feat: bond lifecycle for operations — transfers, terms, redemption, coupons (M10)`
- PR：[digiquick-api#62](https://github.com/DigitalAssetClearingServiceLimited/digiquick-api/pull/62)、[digiquick-app#138](https://github.com/DigitalAssetClearingServiceLimited/digiquick-app/pull/138)、[digiquick-admin#130](https://github.com/DigitalAssetClearingServiceLimited/digiquick-admin/pull/130)，base 都是 `v2/develop`，說明互相連結（三個要一起合併）
- 狀態：已開 PR，等待審查與合併；lint、build、完整測試通過，畫面沒有在瀏覽器實際操作過

M10 估算 14 人天，加上估算沒涵蓋的約 0.5 人天：

| 項目 | 估算 | 結果 |
| --- | --- | --- |
| 存續操作後端 | 4 | 完成轉讓、`SET_TERMS`、`SET_INFORMATION` 與核准流程；**換錢包沒做**（D3） |
| 到期與贖回後端 | 2 | 完成（到期 cron、本金確認、分批 `BATCH_BURN`、`REDEEMED`） |
| admin 存續操作頁 | 3.5 | 完成（新頁面 Bond Lifecycle） |
| APP 存續畫面 | 2.5 | 完成（投資人 TRANSFER 與紀錄、發行方 LIFECYCLE 視窗） |
| 付息紀錄 | 2 | 完成（依快照記錄實付金額；不計算利息） |
| `MANAGE_LIFECYCLE` 權限（估算外） | 0.5 | 完成 |

## 0. 決定

使用者要求直接開發到開 PR，D0–D16 由 AI 照開發流程第 2 節的「建議」採用，**沒有先問使用者**，review 時可以改。

開發時另外決定、沒有問使用者的：

| 問題 | 做法 | 為什麼 |
| --- | --- | --- |
| 模組怎麼切 | 新模組 `core/lifecycle/`：`LifecycleModule`（repo、服務、cron，listener 與 main 都用）、`LifecycleApiModule`（main：GraphQL、條款上傳、畫面資料） | 條款上傳要讀本機磁碟上的檔案，只在 main；listener 只要跟進結果與到期 |
| allowlist 與轉讓放在同一個 intent 嗎 | 不放：先一個 `SET_ALLOWLIST` 的 intent，完成後才建 `BURN_AND_MINT` 的 intent（D5） | 同一個 intent 裡前一個請求失敗，後面的仍會送出；受讓人不在 allowlist 時 `BURN_AND_MINT` 一定失敗 |
| 怎麼知道受讓人已在 allowlist | 受讓人的錢包在這檔 bond 有登記冊異動，或之前的轉讓已完成 allowlist 步驟（`allowlistedAt`） | 不用多打一次冷錢包；登記冊有異動代表之前 mint 或轉入過，一定在 allowlist（被 Aegis 移出時 `BURN_AND_MINT` 失敗，轉讓 `FAILED`，可以重新申請） |
| 受讓人找不到時回什麼 | 找不到、沒有託管錢包、資格不符、轉給自己都回同一句「No eligible investor …」 | 投資人之間看不到彼此（改動說明第 5 節），不能用來探測誰是 DigiQuick 的投資人 |
| 條款核准與上傳的順序 | resolver 先在交易外同步上傳 PDF（`LifecycleTermsFiles`，用 M5 的 `classifyTermsUpload` 判斷結果），拿到 `termsDocumentId` 才在交易裡核准 | D8；上傳失敗就不核准，不會有「已核准但沒有文件」的狀態 |
| 誰的檔案可以當新條款 | 必須是 admin 上傳到 `LOCAL_DISK` 的檔案（`FileUploads` 對到 `Admins`），並通過 M4 的 PDF 檢查 | 不能拿投資人或發行方上傳的檔案當條款 |
| 銷毀前的檢查 | 送出前每個錢包的登記冊持倉必須仍等於確認本金時的 `units`，否則整個送出失敗 | 確認之後如果 Aegis 強制轉移、管理員對齊過，銷毀的數量會錯；要先處理那個錢包 |
| 銷毀批次失敗 | 批次 `FAILED` 時把它的贖回放回（`burnBatchId` = null），下次「BURN」會再送 | 同 M8 mint 批次；`finalOnFailure` 讓失敗的請求不會再送出 |
| `REDEEMED` 放在哪裡判斷 | M9 的 `issueIfSettled` 改成 `advanceIfSettled`，同一個位置處理 `SETTLING → ISSUED` 與 `MATURED → REDEEMED` | 沿用 M9 review 修過的 bond 鎖與「最新一次對帳」保證 |
| 金額的格式 | 畫面資料一律 2 位小數字串（`300000.00`），用 `Decimal` 計算合計 | 避免浮點誤差；前端直接顯示 |
| 發行方看到什麼 | 轉讓與變更沒有檔案 ID、intent、申請人帳號；沒有快照、銷毀批次、贖回持有人清單；有付息與贖回 | D16 |
| 投資人什麼時候可以按 TRANSFER | 只在持倉的 bond 是 `ISSUED` 時顯示；其他檢查（數量、最低持有、凍結、暫停）交給後端回錯誤 | 投資人看不到 offering 的最低持有與倍數設定；後端申請與核准時都會檢查 |
| admin 上傳 PDF 用什麼 | 直接 `fetch` `POST /disk/upload`（cookie 認證，同 Apollo） | admin repo 沒有 axios；不為一個上傳加套件 |

## 1. digiquick-api

### 資料（migration `1789000011000-AddBondLifecycle`）

- `AdminAction` 加 `MANAGE_LIFECYCLE`（`ADD VALUE IF NOT EXISTS`；不在 migration 指派；初始權限、`insert-default-permissions.ts` 有加；既有環境用 `scripts/grant-admin-actions.ts`，README Deployment notes 已更新）。
- `LifecycleChanges`：`kind`、`status`、`step`（`ALLOWLIST`／`TRANSFER`）、轉出／轉入的投資人與錢包、`units`、`allowlistIntentId`、`allowlistedAt`、條款名稱／檔案／文件 ID、合約資訊、`intentId`、原因、申請人角色與帳號、審核人／時間／備註、完成時間、失敗原因。CHECK 約束各種 kind 必填的欄位；部分唯一索引讓每檔 bond 的 `SET_TERMS`、`SET_INFORMATION` 各只能有一筆未結束。
- `Redemptions`（bond＋錢包唯一）：`units`、實付金額、幣別、付款日、參考號、確認人／時間、`burnBatchId`、銷毀時間。
- `BurnBatches`：狀態、`intentId`、建立人、時間。
- `CouponPayments`（`snapshotId` 唯一）＋ `CouponPaymentLines`：兩張都有 insert-only trigger。
- `RegisterEntries` 加 `lifecycleChangeId`、`redemptionId`；kind 檢查改成 `ISSUE`、`ADJUSTMENT`、`TRANSFER`（要 `lifecycleChangeId`）、`REDEEM`（要 `redemptionId`、`units` < 0）；`UQ_RegisterEntries_transfer`（同一筆轉讓同一錢包只能一筆）、`UQ_RegisterEntries_redeem`（同一筆贖回只能一筆）。
- `down()` 全部還原（整合測試會 undo 再重跑）。

### 程式

- `core/lifecycle/models/lifecycle.ts`（純邏輯）：轉讓數量檢查、referenceId（`dq-xfer-<id>-al`、`dq-xfer-<id>`、`dq-terms-<id>`、`dq-info-<id>`、`dq-burn-<batchId>`）與 body、intent 狀態對應、到期判斷、金額格式、付息明細檢查。送給冷錢包的數量用 `core/register/models/register.ts` 的 `toAmount`（最小單位 → 含小數的 token 數量，來自 #63）。
- `LifecycleRepo`：bond（含 offering 的最低持有與倍數、token、發行方 client）、受讓人查詢、變更、贖回、批次、付息。
- `LifecycleChangeService`：申請、提出、核准、退回、撤回；`@OnEvent(INTENT_CHANGED)` 與 cron 的 `syncActive` 跟進結果；到期時退回待核准的轉讓。
- `RedemptionService`：`runMaturity`、`confirmPayment`、`sendBurn`、`syncBurnBatch`、`recordCoupon`。
- `LifecycleViewService`：admin、發行方、投資人看到的資料（D16）。
- `LifecycleTermsFiles`（main）：條款檔案檢查與同步上傳。
- `BondLifecycleCron`（listener，`VAULT_RECONCILE_CRON_TIME`）：先跟進變更與銷毀，再做到期。
- M9：`RegisterEntryKind` 加 `TRANSFER`、`REDEEM`；`ReconciliationTrigger` 加 `LIFECYCLE`；`RegisterIssueCheckEvent` 可帶 `trigger`；`RegisterRepo.hasOpenBurnBatch`；`firstIssuedAt` 也算轉入；`advanceIfSettled`。

### 流程

- **轉讓**：投資人申請（D2、D4）→ admin 核准時再檢查一次 → 受讓人不在 allowlist：`SET_ALLOWLIST` intent（`step` = `ALLOWLIST`）→ 完成後記 `allowlistedAt`、建 `BURN_AND_MINT` intent（`step` = `TRANSFER`）→ 完成：同一個交易寫兩筆 `TRANSFER`、轉讓 `COMPLETED`，commit 後對帳（`LIFECYCLE`）。任何一步 `FAILED` → 轉讓 `FAILED`，登記冊不變。
- **條款**：admin A 提出（名稱、PDF、原因）→ admin B 核准：上傳 PDF 拿 `termsDocumentId` → `SET_TERMS` intent → 完成：更新 `BondAssets` 的條款三個欄位、加一份 bond 文件 `Terms: <名稱>`（`ONLY_DISCLOSE_TO_INVESTORS`）。
- **資訊**：admin A 提出（≤ 2000 字、原因）→ admin B 核准 → `SET_INFORMATION` intent → 完成：更新 `onChainInformation`。
- **到期**：cron：`ISSUED` 且香港今天 ≥ `repaymentDate` → `MATURED`（`MATURITY_REACHED`，SYSTEM），待核准的轉讓 → `REJECTED`（「The bond matured.」）。
- **贖回**：`MATURED` → 每個錢包確認本金（`units` = 當時登記冊持倉；錢包有進行中的轉讓時不行）→「BURN」：已確認、不在批次中的贖回，每 20 個一批 `BATCH_BURN`（`finalOnFailure`）→ 完成：每列寫一筆 `REDEEM`，commit 後對帳 → 對帳 `MATCHED`、登記冊合計 0、沒有進行中的批次 → `REDEEMED`（`REDEMPTION_COMPLETED`）。
- **付息**：選一份還沒記過的快照，每位持有人填實付金額（可以 0）→ 寫入後不能改。

### GraphQL

- Query：`bondLifecycles`（admin `VIEW_OFFERINGS` 看全部、發行方看自己的）、`bondLifecycle(assetId)`、`myBondLifecycle`（投資人）。
- Mutation：投資人 `requestBondTransfer`、`withdrawBondTransfer`；admin（`MANAGE_LIFECYCLE`）`proposeBondTermsChange`、`proposeBondInformationChange`、`approveLifecycleChange`、`rejectLifecycleChange`、`withdrawLifecycleChange`、`confirmRedemptionPayment`、`sendRedemptionBurn`、`recordCouponPayment`。
- `api.graphql` 只加了 M10 的型別、欄位與 enum 值（353 行）。本機啟動 main 產生 schema 後，用 graphql-js 確認跟產生的定義相同；唯一不同的 `Mutation.addAdminAccount` 是既有的落差。

## 2. 前端

### digiquick-admin

- 側欄 ASSET 下新增 **Bond Lifecycle**（`/bondLifecycle`）：`ISSUED` 之後的冷錢包 bond、狀態、到期日、待審的轉讓與變更數、贖回進度。
- **LIFECYCLE** 視窗：未結束的轉讓與變更（REVIEW… → 備註、APPROVE AND SEND／REJECT；自己提出的只能 WITHDRAW）；`ISSUED` 時 NEW TERMS…（名稱、上傳 PDF、原因）與 NEW INFORMATION…；到期後每位持有人的贖回狀態、CONFIRM PRINCIPAL…、BURN N HOLDINGS、銷毀批次；快照與 RECORD COUPON…、已記錄的付息；歷史紀錄。沒有 `MANAGE_LIFECYCLE` 時只能看並顯示說明。
- Bond Register 的文字加上 `TRANSFER`、`REDEEM` 異動與 `LIFECYCLE` 對帳。
- 新 hook：`useBondLifecycles`、`useBondLifecycle` 與八個 mutation（`useBondLifecycleMutations.ts`）。

### digiquick-app

- 投資人 **My Holdings**：`ISSUED` 的持倉有 **TRANSFER**（受讓人公司註冊號碼、數量、原因）；頁面下方新增轉讓（轉出可在待核准時 WITHDRAW）、收到的付息、贖回。
- 發行方 bond 清單：`ISSUED`、`MATURED`、`REDEEMED` 時有 **LIFECYCLE**：轉讓與變更、付息、贖回。
- 新 hook：`useBondLifecycle`、`useMyBondLifecycle`、`useRequestBondTransfer`、`useWithdrawBondTransfer`。

### types.ts

兩個前端都用本機 API 跑 `graphql-codegen`（暫時的設定檔指向 `http://localhost:4199/graphql`，沒有 commit），只保留 M10 新增的型別、欄位與 enum 值（各 335 行），其他因為 schema 順序不同而變動的部分沒有放進來，同 M9。

## 3. 驗證

| 項目 | 結果 |
| --- | --- |
| api 完整 `yarn test --runInBand`（所有整合測試接本機 Postgres） | Node 16：31 個 suite、322 個測試全過；Node 18（mock server 那組 3 個 suite）：56 個測試全過。merge #63 並改用 `toAmount` 後：Node 16 共 328 個、Node 18 共 57 個全過 |
| 單元測試 `core/lifecycle/models/lifecycle.spec.ts` | 11 個（換算改由 `register.spec.ts` 的 `toAmount` 測試涵蓋）：轉讓數量檢查（倍數、最低持有雙方、可轉數量扣凍結與保留）、referenceId 與 body、intent 狀態對應、到期判斷、本金與付息金額、付息明細 |
| 存續整合測試（Postgres，`core/lifecycle/test/lifecycle.integration.spec.ts`，假的冷錢包） | 6 個：新受讓人 allowlist → `BURN_AND_MINT` → 兩筆 `TRANSFER` → 對帳 `MATCHED`（`LIFECYCLE`）、各種數量錯誤、受讓人找不到時同一個錯誤、待核准的轉讓保留數量、投資人雙方看到的資料、已知 allowlist 的受讓人直接轉；轉讓失敗不寫登記冊、撤回、退回要備註、凍結與部分凍結與暫停、受讓人資格過期不能核准；條款與資訊要另一位 admin、同時只能一筆、鏈上完成才更新 bond 與文件、發行方看不到檔案與帳號；付息：明細要齊、付息日範圍、同一快照一次、trigger 擋改刪、admin 與投資人看到的金額；到期 → 待核准的轉讓被退回、`MATURED` 後不能轉讓或提出、本金確認的錯誤、批次失敗放回、`REDEEM` 後仍有持倉留 `MATURED`、全部銷毀 → `REDEEMED`；確認後登記冊變了 → 不能銷毀；`decimals` = 4 時轉讓與銷毀送出 token 數量（10、20、30），登記冊仍記 units |
| M9 migration 補寫測試 | 改成 undo 兩次（M10、M9）再重跑，照常通過 |
| mock server 整合測試（加在 `core/cmtat/test`） | 3 個：`SET_ALLOWLIST` → `BURN_AND_MINT`，mock 的餘額與 allowlist 跟登記冊一致、對帳 `MATCHED`；新條款上傳 + `SET_TERMS` 與 `SET_INFORMATION`，mock 的 token 與 `BondAssets` 都更新；到期 → 兩個錢包確認本金 → `BATCH_BURN` → mock `totalSupply` 0 → `REDEEMED`。原本的 23 個照常通過 |
| `yarn lint`、`yarn build main`、`yarn build listener`、`tsc --noEmit` | 通過；eslint 只有整合測試的 non-null assertion warning（跟之前一樣） |
| 本機啟動 main（Node 16） | migration 執行到 `AddBondLifecycle1789000011000`、schema 有新型別 |
| admin、app：`yarn build`、pre-commit 的 `eslint --max-warnings 0`、prettier、`tsc --noEmit` | 通過 |
| 前端新的 GraphQL 操作對 `api.graphql` 檢查 | admin 10 個、app 4 個全對 |
| 用 token 打 GraphQL 檢查權限 | **這次沒有做**（M9 有做）；權限沿用 M7–M9 的 `adminCan`、`issuerActor`、投資人檢查，整合測試只測服務層 |
| 畫面 | 用 headless Chrome（puppeteer）在暫存資料庫 `digiquick_m10_ui_it` 上操作過，見下面「瀏覽器測試」 |

整合測試的執行方式（資料庫名稱必須以 `_it` 結尾；mock server 那組要用 Node 18）：

```bash
cd digiquick-api
LIFECYCLE_IT_DATABASE_URL=postgres://<user>:<password>@127.0.0.1:5432/digiquick_lifecycle_it \
yarn test core/lifecycle

CMTAT_IT_DATABASE_URL=postgres://<user>:<password>@127.0.0.1:5432/digiquick_cmtat_it \
VAULT_IT_MOCKSERVER_DIR=../mockserver \
yarn test core/cmtat/test
```

**本機資料庫**：這次為了產生 schema 與跑 codegen，`yarn migration:run` 直接用了 `ormconfig.json` 指向的本機 `digiquick`（M9 用的是暫存資料庫 `digiquick_m9_local`）。本機 `digiquick` 原本停在 `AddFigiToBondAssetTable1789000000000`，這次一起執行了 M1–M10 的 11 個 migration（`CreateVaultTables1789000001000` 到 `AddBondLifecycle1789000011000`）。啟動 main 時只讀了既有的權限與 super admin，沒有寫入。之後已經用 `yarn migration:revert` 11 次還原，本機 `digiquick` 回到 `AddFigiToBondAssetTable1789000000000`。

### 瀏覽器測試

環境：mock server（4010）、main（4199）、listener，都接暫存資料庫 `digiquick_m10_ui_it`；app（3001）、admin（3002）用 `next dev` 指向本機 API。

| 流程 | 結果 |
| --- | --- |
| app：投資人 A 在 My Holdings 按 TRANSFER | 數量不合（剩下低於最低持有、受讓人低於最低持有）時顯示錯誤；正確數量送出後「Transfers」出現待核准，可撤回 |
| admin：Bond Lifecycle 核准轉讓 | 完成；登記冊兩筆 `TRANSFER`、對帳 `MATCHED`（`LIFECYCLE`），mock 餘額一致 |
| admin：新資訊、新條款（上傳 PDF）由 admin1 提出、admin2 核准 | 都完成；bond 的條款名稱與資訊更新，mock 的 token 也更新；提出的人看不到核准按鈕 |
| admin：依記錄日快照記錄付息 | 完成；admin、發行方、投資人 A 看到的金額正確 |
| listener：到期 | `repaymentDate` 是今天的 bond 由 cron 改成 `MATURED`，My Holdings 的 TRANSFER 變成「—」 |
| admin：逐個錢包確認本金、銷毀 | 三位小數的金額不能送出；`BATCH_BURN` 完成後 `REDEEMED` |
| app：投資人 A、C 的紀錄，發行方的 LIFECYCLE 視窗 | 資料正確 |

找到的畫面問題：

1. **admin**：每次操作後 Bond Lifecycle 視窗會自己關掉。原因是 `LifecycleTable` 的欄位 render 函式寫在元件裡面，列表 refetch 時按鈕被重新 mount。改成放在模組層級後，連續操作視窗都保持開著。
2. **app**：已撤回的變更顯示「completed 時間」（API 的 `completedAt` 是結束時間，不分結果）。改成依狀態顯示（completed／withdrawn／rejected／failed）。
3. **app**：My Holdings 下方紀錄區在沒有資料時很窄；改成固定寬度。
4. My Holdings 表格加了 Transfer 欄後在 1400px 寬的視窗需要左右捲動（沒有改）。

第 1–3 項已 commit：admin `275ba98`、app `9edfae4`（lint、`yarn build`、pre-commit 通過）。第 1 項在瀏覽器確認過；第 2 項之後也在瀏覽器確認過。

複審（`275ba98`）再找到：列表刷新時有新的 bond 插在上方，已開啟的存續視窗會換到另一檔 bond、草稿被清掉。原因是共用的 `Table` 用列的位置當 React key。修正：

- admin `c2f039f`：`Table` 加上選用的 `rowKey`；存續列表用 `assetId`，已有資料時重新載入不換成轉圈。瀏覽器重現：暫時把 USDSN2 移出列表、開 USDSN1 的視窗打草稿、放回 USDSN2 後 refetch → 舊版視窗變成 USDSN2、草稿消失；新版停在 USDSN1、草稿保留。
- app `49d17f4`：同類問題。My Holdings 的欄位在 render 時建立，加上位置當 key，持倉多一檔時 TRANSFER 視窗會關掉、草稿消失。欄位改放模組層級（`TransferBtn` 改靠 `refetchQueries`），持倉用 `assetId`、發行方 bond 列表用 asset id 當 `rowKey`。瀏覽器重現（舊版視窗關掉）並確認修正。

## 3.1 複審修正（api `5b9b8e3`、`a43733c`）

複審重現兩個缺陷，已修正：

- **P1 重複入冊**：鏈上已完成、DigiQuick 還沒收到結果時，admin 先「對齊登記冊」（M9 D7 的 `ADJUSTMENT`），之後收到的完成又寫一次同一筆異動（轉讓雙方 100,000／400,000，應為 200,000／300,000；銷毀後 −300,000）。修正：`RegisterService.align` 在這檔 bond 有 `IN_PROGRESS` 或 `ATTENTION_REQUIRED` 的 mint 批次（M8）、`IN_PROGRESS` 的轉讓、`IN_PROGRESS` 或 `ATTENTION_REQUIRED` 的銷毀批次時拒絕對齊（`RegisterRepo.openRegisterOperations`），只由完成時入冊。三者的完成與對齊都拿同一個 bond 鎖，所以檢查和寫入之間不會插進別的。M8 的 mint 也有同樣的問題，一起擋。
- **P2 多筆轉讓低於最低持有**：`transferErrors` 原本只用「持有 − 這一筆」檢查最低持有。`5b9b8e3` 改成扣掉雙方其他未結束的轉讓，但核准時也把**待核准**的轉讓當成會完成：持有 300,000、待核准 100,000 時，200,000 的轉讓可以先核准完成，之後 100,000 撤回，只剩 100,000（第二次複審）。`a43733c` 分開申請與核准：
  - **申請**：雙方所有未結束的轉讓都當成會完成（提早告訴投資人）。
  - **核准**：只算不會被撤銷的。轉出方用登記冊目前的持有檢查最低持有；受讓方扣掉自己進行中的轉出；同一個轉出錢包一次只能有一筆已核准、進行中的轉讓（否則「Another transfer from the sender’s wallet is in progress」），所以核准時的持有就是完成時的持有。
- 測試：單元測試 1 個；Postgres 整合測試 3 個（對齊在 mint、轉讓、銷毀進行中被拒，完成後登記冊 200,000／400,000、最後歸零 `REDEEMED`；兩筆轉讓合計會低於最低持有時申請被拒；持有 300,000、待核准 100,000 時 200,000 不能先核准，100,000 進行中時第二筆要等，依序完成後 0／300,000／400,000）。三個整合測試都在修正前的程式失敗、修正後通過。Node 16：31 個 suite、332 個測試全過；Node 18（mock server）：3 個 suite、57 個測試全過；lint、`build main`、`build listener` 通過。

## 4. 上線

- 資料庫 migration：`1789000011000-AddBondLifecycle`（五張新表、兩個 trigger、`RegisterEntries` 兩個欄位與新的 kind 檢查、`AdminAction` 一個值；沒有補寫資料），啟動時自動執行。
- 新權限 `MANAGE_LIFECYCLE`：既有環境在 migration 之後執行 `yarn run-script scripts/grant-admin-actions.ts "Super Admin" MANAGE_LIFECYCLE`，相關 admin 登出再登入；其他角色由營運決定。
- **沒有新的環境變數**：listener 的 Bond Lifecycle cron 用 `VAULT_RECONCILE_CRON_TIME`，只在設定了 `AEGIS_VAULT_API_BASE_URL` 時註冊。
- 上線後已經過了 `repaymentDate` 的 `ISSUED` bond 會在第一次 cron 變成 `MATURED`。
- 三個 PR 要一起合併、一起部署。

## 5. 待決定與後續

- [ ] D0–D16 是 AI 照建議採用的，請 review 時確認，特別是：D2 用公司註冊號碼指定受讓人、D5 用登記冊判斷受讓人是否已在 allowlist、D8 核准時同步上傳條款、D10 到期時自動退回待核准的轉讓、D11 本金確認後持倉變了就不能銷毀、D14 付息不計算。
- [ ] **換錢包沒做**（D3）：每個客戶只有一個託管錢包（`VaultWallets` 在 client＋用途唯一），需要時要先決定多錢包的模型。
- [ ] **利息計算沒做**：付息只記錄實付金額；由誰計算待定（改動說明第 10 節）。
- [x] **既有問題（M8，不是這次的改動）**：M8 mint 送給冷錢包的 `amount` 直接用最小單位，`decimals` > 0 的 token 會鑄出 10^decimals 倍。另開 [digiquick-api#63](https://github.com/DigitalAssetClearingServiceLimited/digiquick-api/pull/63)（`v2/fix/m8-mint-decimals`）修正：新增 `toAmount`（M9 `toUnits` 的反向），mint 依 bond 的 `decimals` 換算；mock server 測試用 4 位小數的 token 走完 mint 到 `ISSUED`，換回舊寫法會失敗。#63 已 merge 進 M10 分支，M10 的轉讓與銷毀改用 `toAmount`（commit `668fe62`），原本的 `unitsToAmount` 刪除；建議 #63 先合併。已經用舊程式 mint 過、`decimals` > 0 的 bond 要個別處理。
- [ ] 沒做的測試：用 token 打 GraphQL 檢查權限；headless Chrome 端對端；同一檔 bond 的轉讓與銷毀同時進行（到期後不能轉讓，進行中的轉讓會擋住該錢包確認本金）。
- [ ] 轉讓、付息、贖回的 email 通知在 M11。
- [ ] 既有問題（不是這次的改動）：admin `useUpdateAssetTimeInterval` 的變數型別（M7 已記錄）；commit 的 `api.graphql` 落後 `v2/develop`（其他功能沒有重新產生）。
