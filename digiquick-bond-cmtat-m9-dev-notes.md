# DigiQuick bond 冷錢包 CMTAT：M9 登記冊與對帳開發紀錄

- 日期：2026-12-03
- 依據：[M9 開發流程](digiquick-bond-cmtat-m9-dev-plan.md)（決定 D0–D12）、[整體改動說明](digiquick-bond-cmtat-vault-changes.md) 第 1、5、6、9 節、[串接指南 v0.7](digiquick-integration-guide-v0.7.md) 第 5、9、10 節
- 流程：[DigiQuick 開發流程](digiquick-development-workflow.md)
- Repo：`digiquick-api`、`digiquick-app`、`digiquick-admin`
- 分支：三個 repo 都是 `v2/feature/m9-bond-register`，從 `origin/v2/develop` 開（api `34f1c92`、app `f643a84`、admin `2ae45af`，已含 M8）
- Commit：api `9d276d4 feat: bond register and three-way reconciliation (M9)`、app `4069e59 feat: bond holders for issuers and holdings for investors (M9)`、admin `165bd5f feat: bond register and reconciliation for operations (M9)`；review 第一輪修正 api `b78e4a4`、第二輪 api `1c7d140`（第 6 節）
- PR：[digiquick-api#61](https://github.com/DigitalAssetClearingServiceLimited/digiquick-api/pull/61)、[digiquick-app#137](https://github.com/DigitalAssetClearingServiceLimited/digiquick-app/pull/137)、[digiquick-admin#129](https://github.com/DigitalAssetClearingServiceLimited/digiquick-admin/pull/129)，base 都是 `v2/develop`，說明互相連結（三個要一起合併）
- 狀態：已開 PR；review 第一、二輪的問題已修正並 push（第 6 節），等待重新審查與合併；lint、build、完整測試通過，畫面沒有在瀏覽器實際操作過

M9 估算 11.5 人天，加上估算沒涵蓋的約 1 人天：

| 項目 | 估算 | 結果 |
| --- | --- | --- |
| 登記冊後端 | 4 | 完成（異動表、三方對帳、記錄日快照） |
| Aegis 後台事件 | 2 | 完成（webhook 落地、告警、對帳、確認） |
| admin 持有人與對帳頁 | 3.5 | 完成（新頁面 Bond Register） |
| APP 持有人與持倉 | 2 | 完成（發行方 HOLDERS 視窗、投資人 My Holdings） |
| `MANAGE_REGISTER` 權限（估算外） | 0.5 | 完成 |
| `ISSUED` 改成等對帳一致（估算外，D5） | 0.5 | 完成（M8 的整合測試改成經過對帳） |

## 0. 決定

使用者要求直接開發到開 PR，D0–D12 由 AI 照開發流程第 2 節的「建議」採用，**沒有先問使用者**，review 時可以改。

開發時另外決定、沒有問使用者的：

| 問題 | 做法 | 為什麼 |
| --- | --- | --- |
| 模組怎麼切 | 新模組 `core/register/`：`RegisterRepoModule`（只有 repo，給 `OfferingModule` 用來寫 `ISSUE`）、`RegisterModule`（服務、cron）、`RegisterApiModule`（main 的 GraphQL） | `OfferingModule` 要寫登記冊，登記冊要讀分配；只共用 repo 避免模組互相依賴 |
| M8 怎麼通知「可以發行了」 | `SettlementService` 在 commit 後送事件 `register.issue-check`，`ReconciliationService` 收到後對帳 | 同上，避免 `OfferingModule` 依賴對帳服務；事件漏了 cron 會補 |
| webhook 怎麼交給登記冊 | `VaultWebhookService.setOperationEventHandler`：`RegisterService` 啟動時註冊；在 webhook 的交易裡寫事件，commit 後才對帳 | `VaultModule` 不依賴登記冊；寫事件與存 webhook 同一個交易（D6） |
| 同一個後台請求的 webhook 同時到 | 第一筆用 `INSERT … ON CONFLICT DO NOTHING` 寫入，其他鎖住那列、`seq` 較大才更新 | mock server 整合測試發現：`PROCESSING`、`COMPLETED` 兩筆同時到時，兩邊都查不到列，一邊撞唯一鍵回 500，等 Aegis 重送 |
| 快照記哪一次對帳 | 做快照當下最新的一次（不是記錄日當時的） | 快照是事後做的；記下「做快照時登記冊有沒有對過」比較有用 |
| admin 清單 | `bondRegisters` 不分頁，回所有 `SETTLING` 之後的冷錢包 bond | 數量少；需要時再加 |
| 發行方看到的對帳 | 只有最新一次的狀態、時間、暫停／停用；不給逐列數字（`lines` 為 null） | D11 |
| 投資人的凍結資訊 | 取最新一次對帳裡自己錢包的那幾列 | D8：凍結以鏈上為準 |

## 1. digiquick-api

### 資料（migration `1789000010000-AddBondRegister`）

- `AdminAction` 加 `MANAGE_REGISTER`（`ADD VALUE IF NOT EXISTS`；不在 migration 指派；初始權限、`insert-default-permissions.ts` 有加；既有環境用 `scripts/grant-admin-actions.ts`，README Deployment notes 已更新）。
- `RegisterEntries`：bond、持有人（`INVESTOR`／`ISSUER`）、託管錢包、`units`（帶正負號的整數，不能為 0）、`kind`（`ISSUE`／`ADJUSTMENT`）、來源（`mintBatchId`＋`allocationId`，或 `reconciliationId`＋`operationEventId`）、原因、操作人、時間（`clock_timestamp()`）。同一筆分配只能有一筆 `ISSUE`（部分唯一索引 `UQ_RegisterEntries_issue`）。
- `Reconciliations`（狀態 CHECK `MATCHED`／`MISMATCHED`／`ERROR`、觸發來源、登記冊合計、鏈上 `totalSupply`、暫停、停用、差異數、說明、對帳時登記冊最後一筆異動的 id）＋ `ReconciliationLines`（每個錢包一列：登記冊、冷錢包的帳、鏈上、凍結、allowlist、是否一致）。
- `HoldingSnapshots`（bond＋記錄日唯一）＋ `HoldingSnapshotLines`。
- `VaultOperationEvents`（`requestId` 唯一、`seq`、發行方、`cmtatAction`、狀態、`txHash`、原始 payload、觸發對帳的時間、確認人／時間／備註）。
- `RegisterEntries`、`HoldingSnapshots`、`HoldingSnapshotLines` 有 trigger 擋 UPDATE、DELETE（函式用 `CREATE OR REPLACE`，同 M8）。
- 補寫：從 M8 的 `Settlements`（`mintedAt` 不為空、分配 `MINTED`）寫 `ISSUE`；從 M1 存下的 `VaultCallbacks`（`referenceId` 為 null 的 `OPERATION_STATUS_CHANGED`，每個請求取 `seq` 最大的）寫 `VaultOperationEvents`。

### 程式

```
core/register/
  models/register.ts                 純邏輯：持倉加總、decimals 換算、三方比對、對齊的條件與 delta、記錄日、
                                     香港日結束時間、持有比例
  models/register-events.ts          register.issue-check
  repositories/register.repo.ts
  services/vault-holders-reader.ts   GET …/cmtat/tokens/{id} 與 holders 四種 type 依序翻頁（每頁 25）
  services/reconciliation-service.ts 三方對帳、MATCHED 後 SETTLING → ISSUED、issue check、cron 用的批次對帳
  services/register-service.ts       後台事件落地與對帳、確認、對齊、快照
  services/register-view-service.ts  GraphQL 的回傳（admin／發行方／投資人）
  services/cron-register-reconcile.ts  listener cron「Reconcile Bond Register」
  resolvers/register.resolver.ts
  test/fake-holders-source.ts        整合測試用的假冷錢包
```

改到的既有程式：

- `SettlementService`：mint `COMPLETED` 時在同一個交易寫 `ISSUE`；分配都已最終且有交付時不再直接 `ISSUED`，commit 後送 issue check（D5）。全部註銷 → `CANCELLED` 不變。
- `VaultWebhookService`：`referenceId` 為 null 的事件交給註冊的 handler（同一個交易），commit 後執行它回傳的工作。
- listener：`RegisterModule`、cron；main：`RegisterApiModule`；新的選填環境變數 `REGISTER_RECONCILE_CRON_TIME`。

### 流程

- **寫入**：mint 批次 `COMPLETED` → 每筆交付的分配一筆 `ISSUE`（`units` = 分配量）。
- **對帳**：讀 token（`totalSupply`、`paused`、`deactivated`）與 holders 四種 type；每個錢包比登記冊、`confirmedAmount`、`balance`，另比登記冊合計與 `totalSupply`。冷錢包連不上 → `ERROR`。讀完後登記冊有新異動 → `MISMATCHED`（說明「register changed during the reconciliation」）。對不到登記冊的錢包，從 `VaultWallets` 找持有人。
- **`ISSUED`**：`MATCHED` 後鎖 bond；仍是 `SETTLING`、分配都已最終、登記冊在對帳後沒有變 → `ISSUED`（`SETTLEMENT_COMPLETED`，SYSTEM，備註 `reconciliation <id>`）。
- **後台事件**：寫 `VaultOperationEvents`；`COMPLETED` 時 log `error`，commit 後對該發行方所有有登記冊的 bond 對帳（用 `reconcileRequestedAt` 搶，cron 會補漏掉的）；admin 填備註確認。
- **對齊**：只能對最新一次、`MISMATCHED` 的對帳；所選錢包都要「帳 = 鏈」、對得到持有人、而且有差異；原因 1–500 字；登記冊在那次對帳後沒有變。每個錢包一筆 `ADJUSTMENT`（鏈上 − 登記冊），然後再對帳一次。
- **快照**：記錄日 < 今天（香港）；持倉 = 記錄日 23:59:59.999（香港）前的異動加總；cron 在 bond 的 `recordDate` 過了之後自動做。

### GraphQL

| 操作 | 誰 |
| --- | --- |
| `bondRegisters`、`reconciliation(id)`、`vaultOperationEvents(acknowledged)` | admin，`VIEW_OFFERINGS` |
| `bondRegister(assetId)`、`holdingSnapshot(id)` | admin（`VIEW_OFFERINGS`，全部資料）；發行方（自己的 bond，沒有異動、逐列對帳、事件） |
| `myHoldings` | 投資人自己的 |
| `reconcileBond(assetId)`、`alignRegister(reconciliationId, walletIds, reason, operationEventId)`、`takeHoldingSnapshot(assetId, recordDate)`、`acknowledgeVaultOperationEvent(id, note)` | admin，`MANAGE_REGISTER` |

`api.graphql` 只加了這次的型別與欄位（281 行），用 graphql-js 確認跟程式產生的定義相同（commit 的 `api.graphql` 本來就落後 `v2/develop` 其他功能，這次沒有一起更新）。

## 2. 前端

### digiquick-admin

- 側欄 ASSET 下新增 **Bond Register**（`/bondRegister`）：有登記冊的冷錢包 bond、狀態、合計、持有人數、最新對帳、待確認的後台事件；頁面上方列出所有未確認的 Aegis 後台操作，可以確認。
- 登記冊視窗：持有人（比例、凍結）；最新對帳與每個錢包的三個數字、不能對齊的原因；RECONCILE NOW；勾選錢包後 ALIGN SELECTED…（原因、可選關聯的後台事件）；快照清單（可展開持有人）與 TAKE SNAPSHOT（日期上限是昨天）；異動明細；發行方的後台操作與確認。沒有 `MANAGE_REGISTER` 時只能看並顯示說明。
- 新 hook：`useBondRegisters`、`useBondRegister`、`useHoldingSnapshot`、`useVaultOperationEvents`、`useReconcileBond`、`useAlignRegister`、`useTakeHoldingSnapshot`、`useAcknowledgeVaultOperationEvent`。

### digiquick-app

- 發行方：bond 清單在 `SETTLING`、`ISSUED`、`MATURED`、`REDEEMED` 時顯示 **HOLDERS**：持有人、比例、凍結、最新對帳的狀態（「Matches the cold wallet and the chain」等）、暫停／停用、記錄日快照。
- 投資人：新頁 **My Holdings**（`/investor/holdings`，導覽列與手機選單都有）：bond、發行方、持倉、狀態、凍結、交付時間。

兩個前端的 `utils/hooks/types.ts` 都用本機 API 跑 codegen（暫時 config 指向 `http://localhost:4079/graphql`，沒有改 `codegen.yml`），再跑 prettier，只有新增（各 258 行）。

## 3. 驗證

| 項目 | 結果 |
| --- | --- |
| api 完整 `yarn test --runInBand`（所有整合測試接本機 Postgres） | Node 16：29 個 suite、298 個測試全過；Node 18（mock server 那組 3 個 suite）：53 個測試全過 |
| 單元測試 `core/register/models/register.spec.ts` | 13 個：持倉加總、decimals 換算、三方比對（各種不一致、外部地址、holders 沒列的錢包、合計）、對齊條件與 delta、記錄日、香港日結束、比例 |
| 登記冊整合測試（Postgres，加在 `core/offering/test/settlement.integration.spec.ts`，假的冷錢包） | 7 個：mint 寫 `ISSUE`、冷錢包連不上 → `ERROR` 留 `SETTLING`、鏈上不一致 → `MISMATCHED` 留 `SETTLING`、恢復 → `ISSUED`（log 記對帳 id）、trigger 擋改刪、同一筆分配不能有第二筆 `ISSUE`；對帳期間登記冊有變 → 不算一致；強制轉移：webhook → 事件 → 發行方 bond 都對帳 → 帳≠鏈不能對齊 → 修好後對齊兩個錢包 → `MATCHED`、舊的對帳不能對齊、`seq` 較舊與重複 webhook 不改、admin／發行方／投資人看到的資料、確認一次；凍結與暫停 → 仍 `MATCHED`、持有人顯示凍結；快照：今天與錯誤日期被拒、截止時間、唯一、trigger 擋改、cron 做 bond 的記錄日；交割前沒有登記冊；**migration 補寫**：undo 再重跑 migration，`ISSUE` 與事件跟原本相同 |
| M8 整合測試 | 9 個照常通過（`ISSUED` 改成經過對帳） |
| mock server 整合測試（加在 `core/cmtat/test`） | 3 個：交割 → mint → 對帳讀 mock 的 holders → `MATCHED` → `ISSUED`；`/mock/aegis-operations` 強制轉移 → webhook → 事件 → `MISMATCHED`（兩個錢包）→ 對齊 → `MATCHED`、登記冊 150,000／250,000；部分凍結與暫停 → `MATCHED`、凍結 1,000、暫停，登記冊沒有新異動。M5、M7、M8 原本的 20 個照常通過 |
| `yarn lint`、`yarn build main`、`yarn build listener`、`tsc --noEmit` | 通過；eslint 只有整合測試的 non-null assertion warning（跟之前一樣） |
| 本機啟動 main（Node 16，暫存資料庫 `digiquick_m9_local`） | migration 執行到 `AddBondRegister1789000010000`、schema 有新型別 |
| 用本機簽的 token 打 GraphQL | 四個 mutation：只有 `VIEW_OFFERINGS` 的 admin 與發行方 → `Permission error.`；有 `MANAGE_REGISTER` → 通過權限、回 `Bond not found.` 等；`bondRegisters`、`vaultOperationEvents`：admin 有 `VIEW_OFFERINGS` 才行、發行方被拒；`myHoldings`：投資人回空清單、發行方被拒、沒有 token → `Unauthorized` |
| admin、app：`yarn build`、pre-commit 的 `eslint --max-warnings 0`、prettier、`tsc --noEmit` | 通過 |
| 前端的 GraphQL 操作對新 schema 檢查 | app 47 個全對；admin 69 個中 68 個對，1 個是 M7 記錄過的既有問題（`useUpdateAssetTimeInterval`） |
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

mock server 那組原本用客戶端限流每分鐘 120 次（跟正式環境的設定方式相同）。M9 每個後台事件會對發行方所有 bond 對帳（每檔約 5 個請求），測試會被自己的限流卡住幾十秒、超過等待時間，所以測試設定改成每分鐘 1,000 次（mock server 本身是 5,000）。`v2/develop` 上同一組測試也有十幾秒的停頓，原因相同。

啟動 main 用的暫存資料庫 `digiquick_m9_local` 已刪除。沒有動到本機的 `digiquick`。

## 4. 上線

- 資料庫 migration：`1789000010000-AddBondRegister`（六張新表、三個 trigger、`AdminAction` 一個值、補寫既有 M8 交付與後台事件），啟動時自動執行。
- 新權限 `MANAGE_REGISTER`：既有環境在 migration 之後執行 `yarn run-script scripts/grant-admin-actions.ts "Super Admin" MANAGE_REGISTER`，相關 admin 登出再登入；其他角色由營運決定。
- 新的選填環境變數 `REGISTER_RECONCILE_CRON_TIME`（listener，預設 `0 0 * * * *`，每小時），只在設定了 `AEGIS_VAULT_API_BASE_URL` 時註冊。
- **行為改變（M8）**：分配都完成後 bond 不再立刻 `ISSUED`，要等對帳一致；冷錢包不可用時會停在 `SETTLING`，cron 每小時再試。已經 `ISSUED` 的 bond 不受影響。
- 三個 PR 要一起合併、一起部署。

## 5. 待決定與後續

- [ ] D0–D12 是 AI 照建議採用的，請 review 時確認，特別是：D5 `ISSUED` 要等對帳一致、D7 只允許「帳 = 鏈」的錢包對齊、D9 快照要等記錄日結束。
- [ ] **限流**：正式環境 `AEGIS_VAULT_RATE_LIMIT_PER_MIN` 預設 60。每小時對帳、每個後台事件都會對每檔 bond 打約 5 個請求，bond 多時會跟業務請求搶額度（請求會排隊，不會失敗）。要不要分開額度、或事件後只對特定 bond，等 Aegis 的實際限額確定後再決定。
- [ ] 後台事件沒有代幣、對象、數量（指南第 5 節），所以影響要靠對帳查；請 Aegis 在 RequestView 加上 `cmtatTokenId` 的話可以只對那一檔。
- [ ] 沒做的測試：headless Chrome 端對端；發行方看別家 bond 的 resolver 測試（權限邏輯跟 M7、M8 共用 `issuerActor`，只用 token 打過不存在的 bond）；外部地址（`*_EXTERNAL`）的 holders 只有單元測試。
- [ ] 告警只有 log `error`；email 在 M11。
- [ ] 轉讓（`TRANSFER`）、贖回（`REDEEM`）異動在 M10。
- [ ] 既有問題（不是這次的改動）：admin `useUpdateAssetTimeInterval` 的變數型別（M7 已記錄）；commit 的 `api.graphql` 落後 `v2/develop`（其他功能沒有重新產生）。

## 6. Review 修正

### 第一輪（2026-12-03）

複審重現兩項 P1，三個 PR 都沒有合併。兩項都只改 api（`b78e4a4`），GraphQL schema 不變，app、admin 不用改。

| 問題 | 原因 | 修正 |
| --- | --- | --- |
| P1：較舊的對帳結果可錯誤觸發發行。較新的對帳已發現不一致，但較早開始、較晚完成的 `MATCHED` 對帳仍把 bond 從 `SETTLING` 推進 `ISSUED` | 「最新一次對帳」用 `id` 排序，`id` 是存檔時才給的；`issueIfSettled` 只檢查登記冊有沒有變，沒有檢查有沒有更新的讀數 | 「最新」改成**最後開始**的對帳（`startedAt` 再 `id`），因為它最後讀冷錢包與鏈。`issueIfSettled` 在鎖住 bond 後要求這次對帳就是最新的，否則只 log warn、不發行。對齊、快照、畫面都用同一個「最新」，所以較舊的結果也不能拿來對齊 |
| P1：缺少冷錢包帳面餘額時，對齊可錯誤沖銷持倉。鏈上為 0、冷錢包沒回 `confirmedAmount` 時，對齊成功把 300,000 沖成 0 | `compareHoldings` 把託管錢包缺少的 `confirmedAmount` 當成 `'0'`，對齊的檢查因此看到「帳 = 鏈 = 0」 | 託管錢包缺少帳面餘額時保留 null：這一列一定不一致（即使登記冊等於鏈上），`alignmentBlocker` 回「did not report both its ledger and chain amounts」，不能對齊。沒有登記、鏈上為 0、也沒有帳面餘額的錢包照舊不列出 |

測試：

- 單元測試加 1 個（缺少帳面餘額：鏈上 0 → 不一致且不能對齊；登記冊 = 鏈上 → 仍不一致；空錢包不列出）。
- Postgres 整合測試加 2 個，重現 review 的情境：(1) 較舊的對帳讀完冷錢包後停住，較新的對帳發現強制轉移並先存檔，較舊的 `MATCHED` 晚完成 → bond 仍是 `SETTLING`、最新的是較新那次、較舊的不能對齊；之後新的對帳一致 → `ISSUED`。(2) 鏈上 0、沒有帳面餘額 → `MISMATCHED`、不能對齊、登記冊仍是 300,000。
- 把三個檔案換回修正前的版本，這 3 個新測試都失敗；修正後通過。
- 完整測試：Node 16 共 29 個 suite、302 個測試全過；Node 18（mock server）3 個 suite、53 個測試全過。`yarn lint`、`yarn build main`、`yarn build listener` 通過。

剩下的情況（沒有改）：較舊的對帳在較新的對帳**存檔之前**就完成並發行，這時它是當下唯一的讀數，仍會 `ISSUED`；之後較新的對帳若不一致，會照一般流程告警並顯示差異。要完全排除，需要對帳期間鎖住 bond（會讓 holders 翻頁期間擋住交割），目前不做。（第二輪修正了這一點的一部分：較新的結果不能在檢查與寫入**之間**存檔。）

### 第二輪（2026-12-03）

`b78e4a4` 通過第一輪的兩個重現案例，但複審再重現一項 P1 競態，三個 PR 都沒有合併。只改 api（`1c7d140`），schema 不變。

| 問題 | 原因 | 修正 |
| --- | --- | --- |
| P1：對帳結果的寫入，跟發行、持倉對齊沒有共用同一個 bond 鎖。較新的不一致結果若在最後檢查之後、寫入之前提交，舊結果仍可把 bond 從 `SETTLING` 推進 `ISSUED`，也可把過時的調整寫進登記冊 | 第一輪的「是不是最新一次」檢查在鎖住 bond 的交易裡，但**存對帳結果**不拿這個鎖，所以較新的結果可以在檢查與 `ISSUED`（或 `ADJUSTMENT`）之間提交 | 每次對帳結果（含 `ERROR`）都在先鎖 bond（`BondAssets` 那列 `FOR UPDATE`）的交易裡寫入；對齊、mint 結果本來就拿同一個鎖。「登記冊有沒有變」「是不是最新一次」的檢查與 `SETTLING → ISSUED` 都跟存檔在同一個交易。holders 翻頁仍在鎖外，不會在讀冷錢包期間擋住交割 |

測試：

- Postgres 整合測試加 2 個，在最後一次「最新對帳」檢查時（發行或對齊的交易裡）啟動一次較新、不一致的對帳，給它 300 ms 提交：修正後它要等鎖，發行／對齊用的是檢查當時的結果，較新的結果之後才存（對齊的情況下，它因為讀到對齊前的登記冊而是 `MISMATCHED`「register changed」）。把對帳服務換回 `b78e4a4` 的版本，兩個都失敗（較新的結果在檢查期間提交）。
- 完整測試：Node 16 共 29 個 suite、304 個測試全過；Node 18（mock server）3 個 suite、53 個測試全過。`yarn lint`、`yarn build main`、`yarn build listener` 通過。
- review 提到的重現紀錄 `.m9-review/api-b78e4a4-review.log` 不在本機與遠端，修正是依 review 的描述做的。

