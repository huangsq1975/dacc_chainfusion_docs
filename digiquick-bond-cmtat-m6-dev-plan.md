# DigiQuick bond 冷錢包 CMTAT：M6 認購開發流程

- 日期：2026-12-02
- 依據：[開發功能與工時估算](digiquick-bond-cmtat-dev-estimate.html) 的 M6、[整體改動說明](digiquick-bond-cmtat-vault-changes.md) 第 5、6、6.1、8、10 節、[M5 開發紀錄](digiquick-bond-cmtat-m5-dev-notes.md)
- 流程：[DigiQuick 開發流程](digiquick-development-workflow.md)（第 6 節 AI 規則）
- Repo：`digiquick-api`、`digiquick-app`、`digiquick-admin`
- 基準：`origin/v2/develop`（api `e20f183` 已含 M5）
- 狀態：開發前的計畫。第 2 節的決定已確認（2026-12-02，全部照建議），可以開始開發

M6 是投資人第一次接觸 bond 的地方：發行方開放認購，已通過 KYC 的機構投資人在期間內認購、修改、取消，截止後進入簿記（`BOOK_CLOSED`），交給 M7 分配。

估算 16 人天（後端 6、admin 2、APP 8）：

| 項目 | 估算 | 內容 |
| --- | --- | --- |
| 認購後端 | 4 | `Offering` 開放與截止（含排程）、取消；`Subscription` 建立、修改、取消與檢查 |
| 對外資料與權限 | 2 | 公開版 `BondOfferingDto` 與發行方版 DTO；`OfferingGuard`、`InvestorGuard` |
| APP 投資人 | 5 | 可認購債券列表與詳情、認購表單、我的認購 |
| APP 發行方 | 3 | 發行進度、認購簿與每位投資人明細 |
| admin 認購簿總覽 | 2 | 所有 bond 的認購情況 |

估算沒有涵蓋的：發行方設定認購條件的表單（第 2 節 D1、D2，APP 約 2 人天）、投資人文件的下載權限（D6，後端約 0.5 人天）。合計約 18.5 人天。

## 1. 範圍

**做**：

- bond 狀態 `CONTRACT_SETUP` → `OPEN_FOR_SUBSCRIPTION` → `BOOK_CLOSED`，以及 `OPEN_FOR_SUBSCRIPTION`／`BOOK_CLOSED` → `CANCELLED`（改動說明第 6 節）。
- 認購條件（`Offering`）：期間、最低認購量、遞增單位、發行量上限、價格、交割日。
- 投資人認購（`Subscription`）：建立、修改、取消；每次變更留紀錄。
- 對外資料與權限：投資人只看得到公開認購中的 bond 的公開欄位、自己的認購；發行方看自己 bond 的認購簿與每位投資人明細；admin 看全部。
- 排程：到開始時間自動開放、到截止時間自動截止（listener cron）。

**不做**（之後的里程碑）：

- 分配、`BATCH_SET_ALLOWLIST`（M7）；付款、`BATCH_MINT`（M8）。M6 不送任何冷錢包請求。
- email 通知（開放認購等，M11）；新權限項的權限管理頁（M11，見第 3.5 節）。
- 個人投資人（第二階段）。
- 即時推送（`graphql-ws`）：M6 先用重新整理，列為後續。

## 2. 開發前的決定

2026-12-02 使用者確認：D1–D10 全部照下表「建議」。

| # | 問題 | 決定（照建議） | 為什麼 |
| --- | --- | --- | --- |
| D1 | **誰設定認購條件**（期間、交割日等），在哪裡設定？估算沒有這個表單 | 發行方在 APP 設定，合約 `READY` 後才能設定；開放前可以修改；不另經 admin 覆核 | 分配也是發行方決定（第 6.2 節）；認購條件屬於發行方的商業決定。若要 admin 覆核，D1 改成「發行方送出、admin 核准」，多約 2 人天 |
| D2 | **認購檢查要用結構化數字**。bond 送審時的最低面額、發行量、發行價都是自由文字（例如「USD 200,000 and integral multiples of USD 1,000」） | 在 `Offering` 另存結構化欄位：最低認購量、遞增單位、發行量上限（都以代幣最小單位計，字串存整數）、每單位面額與幣別、發行價（百分比）。發行方在 D1 的表單填，畫面上並列 bond 原本的文字供對照 | 改 bond 欄位要重新雙人覆核（M5 決定部署欄位不能改，這些不是部署欄位但同理）；另存在 `Offering` 不影響 M4、M5 |
| D3 | **一單位代幣代表多少面額**？應付金額＝認購量 × 每單位面額 × 發行價 | 由 D2 的「每單位面額」決定；USDSN27（decimals 0）建議 1 單位 = USD 1 | M6 只顯示「預估應付金額」，正式金額在 M7、M8；但單位要先定，否則認購量沒有意義 |
| D4 | **可以超額認購嗎**？ | 可以：每筆認購不超過發行量上限，合計不設限；合計超過時由 M7 分配時處理 | 第 6.2 節的上限檢查在分配時做；超額認購是常態 |
| D5 | **哪些投資人看得到、能認購** | 公司 KYC `APPROVED`、冷錢包開戶完成、最近一次資格審核通過且 `validUntil` 未過期（或為空）的機構投資人；資格過期的看得到列表但不能認購或修改 | 第 6 節表「所有已通過 KYC 的投資人」；M3 留下 `validUntil` 在 M6 檢查 |
| D6 | **投資人能看哪些文件**？條款 PDF 目前是 `ENCRYPTED`，只有發行方與 admin 能下載（M4、M5 的檔案權限） | 認購期間與之後，符合 D5 的投資人可以看 `PUBLIC` 和 `ONLY_DISCLOSE_TO_INVESTORS` 的文件；條款 PDF 改用 `ONLY_DISCLOSE_TO_INVESTORS`（新 bond），既有的不改 | 投資人沒有條款不可能認購；`ONLY_DISCLOSE_TO_INVESTORS` 本來就有，但下載權限要跟著擴充（第 3.4 節）。既有 bond 的條款要不要補開給投資人，上線前再確認 |
| D7 | **發行方能手動截止、取消嗎** | 手動截止：可以（第 6 節）。取消：`OPEN_FOR_SUBSCRIPTION`、`BOOK_CLOSED` 可以，要填原因，所有認購一併取消。鏈上不動作（還沒 allowlist、沒 mint） | 第 6 節的狀態圖；取消後合約仍在鏈上，要不要請 Aegis 停用另外決定 |
| D8 | **時區** | 存 `timestamptz`；畫面一律顯示香港時間（HKT）並標註 | 認購期間是法律文件上的時間 |
| D9 | **截止後能改認購嗎** | 不能；截止由 DB 時間判斷（不信任前端） | 截止後是 M7 的簿記資料 |
| D10 | **新權限項** | 新增 `VIEW_OFFERINGS`、`MANAGE_OFFERINGS`（第 5 節）；M6 只用 `VIEW_OFFERINGS`（admin 總覽），`MANAGE_OFFERINGS` 留給之後 admin 代為截止或取消 | 權限管理頁的調整在 M11 |

## 3. 設計

### 3.1 狀態

```
CONTRACT_SETUP ──(合約 READY 且條件已設定且到開始時間)──▶ OPEN_FOR_SUBSCRIPTION
OPEN_FOR_SUBSCRIPTION ──(到截止時間，或發行方手動截止)──▶ BOOK_CLOSED
OPEN_FOR_SUBSCRIPTION／BOOK_CLOSED ──(發行方取消)──▶ CANCELLED
```

- bond 狀態仍只由 `BondIssuanceService` 寫（M4），每次變更有 `BondIssuanceStatusLog`。
- 開放的三個條件缺一不可：`CmtatTokens.status = READY`（M5）、`Offering` 已排程、DB 時間 ≥ 開始時間。三個條件任一個成立時都檢查一次（排程 cron、發行方設定條件、合約變 `READY`），避免只靠 cron。
- `Offering.status`：`DRAFT`（發行方還在填）、`SCHEDULED`、`OPEN`、`CLOSED`、`CANCELLED`；跟 bond 狀態在同一個交易內改。

### 3.2 資料（migration `1789000007000-AddOfferings`）

| 表 | 重點欄位 |
| --- | --- |
| `Offerings` | `assetId`（唯一）、`status`（CHECK）、`subscriptionStartAt`、`subscriptionEndAt`、`settlementDate`、`minSubscriptionUnits`、`incrementUnits`、`maxIssueUnits`（numeric 字串，代幣最小單位）、`unitNominal`＋`currency`（D3）、`issuePricePercent`、`openedAt`、`closedAt`、`closedBy`（null＝排程截止）、`cancelledAt`、`cancelledBy`、`cancelReason`、`createdBy`、`updatedBy` |
| `Subscriptions` | `offeringId`、`investorId`、`units`、`status`（`ACTIVE`、`CANCELLED`）、`createdBy`、`updatedBy`（投資人公司的帳號）；同一個 offering 每位投資人只有一筆 `ACTIVE`（partial unique index） |
| `SubscriptionChanges` | 每次建立、修改、取消：`subscriptionId`、`fromUnits`、`toUnits`、`action`、`accountId`、時間。只新增不刪改，發行方與 admin 查得到（認購爭議時用） |

- 數量一律是代幣最小單位的整數字串（第 6 節：API 的 `amount` 是字串），用 `numeric` 存，程式用既有的 `Decimal`。
- 所有新 entity 在 `database/all-entities.ts` 註冊。

### 3.3 認購規則（全部在後端檢查，前端只做提示）

建立或修改時，在同一個交易內先鎖 `Offerings` 那一列：

1. `Offering.status = OPEN`，且 DB 時間在 `[subscriptionStartAt, subscriptionEndAt)`。
2. 投資人符合 D5（公司 KYC、開戶、資格與 `validUntil`）。
3. 數量是整數、≥ `minSubscriptionUnits`、`(units - min) % incrementUnits = 0`、≤ `maxIssueUnits`。
4. 這位投資人在這個 offering 沒有其他 `ACTIVE` 認購（建立時）；修改與取消只能動自己公司的那一筆。
5. 寫 `SubscriptionChanges`。

截止與取消也先鎖同一列，所以「截止」和「最後一刻送出的認購」一定有先後，不會截止後還寫進去。

### 3.4 權限與對外資料（改動說明第 5 節）

- `InvestorGuard`：`CUSTOMER`、`companyKind = INVESTOR`、payload 有 `investorId`；只能讀寫自己的認購。機構的所有員工帳號看到同一份。
- `OfferingGuard`：投資人只看得到 `OPEN`，以及自己有認購紀錄的 offering（截止後仍要看得到自己的認購）。
- **公開版 `BondOffering`**（給投資人，不共用 `AssetDto`）：代號、名稱、ISIN、發行方公司名稱、利率、到期日、付息日、計息方式等 bond 公開欄位、認購條件、狀態、合約地址；文件只列 D6 允許的。不含審核紀錄、簽名、非公開文件、冷錢包請求。
- **發行方版**：自己 bond 的 offering、認購簿（每位投資人：公司名稱、註冊號碼、聯絡信箱、認購量、最後修改時間、變更紀錄）；看不到投資人的 KYC 文件與其他發行方的資料。
- **admin**：`VIEW_OFFERINGS` 看全部 offering 與認購簿。
- **檔案下載**：`FileDownloadController` 目前對非公開文件只放行 `canViewAsset`。D6 要加：符合 D5、且 offering 對他可見的投資人可以下載該 bond `ONLY_DISCLOSE_TO_INVESTORS` 的文件。`ENCRYPTED` 不變。
- 既有的 `assets`、`asset(id)` 對投資人不開放（`canViewAsset` 只給自己公司），投資人一律走新的 offering 查詢。

### 3.5 GraphQL（草案）

| | 誰 | 說明 |
| --- | --- | --- |
| `saveBondOffering(assetId, input)` | 發行方 | 建立或修改條件（`DRAFT`／`SCHEDULED`），合約 `READY` 前也能填，開放後不能改 |
| `scheduleBondOffering(assetId)` | 發行方 | `DRAFT` → `SCHEDULED`；條件齊全才可以；開始時間已過且合約 `READY` 時立即開放 |
| `closeBondOffering(assetId)` | 發行方 | 手動截止 |
| `cancelBondOffering(assetId, reason)` | 發行方 | 取消（D7） |
| `bondOfferings(status, offset, limit)` | 投資人／發行方／admin | 依角色過濾 |
| `bondOffering(id)` | 同上 | 投資人拿到公開版 |
| `subscribe(offeringId, units)`、`updateSubscription(id, units)`、`cancelSubscription(id)` | 投資人 | 第 3.3 節 |
| `mySubscriptions` | 投資人 | 自己公司的認購（含已截止、已取消） |
| `BondAsset.offering`、`offering.book` | 發行方（自己的 bond）、admin `VIEW_OFFERINGS` | 認購簿與變更紀錄 |

`AdminAction` 加 `VIEW_OFFERINGS`、`MANAGE_OFFERINGS`：`PermissionActions.action` 是 PostgreSQL enum `AdminAction`（migration `1642402037483`），之前沒有 migration 加過值。M6 的 migration 用 `ALTER TYPE "AdminAction" ADD VALUE IF NOT EXISTS …`；新值在同一個交易內不能使用，所以不要在同一個 migration 裡把新權限指派給既有角色（down 不移除 enum 值，PostgreSQL 不支援）。既有 admin 要有這兩個權限，由人在權限管理頁指派，或另開一個 migration；這點要在 PR 說明寫清楚。

### 3.6 排程

- listener 新增 cron「Offering Schedule」（跟對帳 cron 同一個時間設定）：開放到期的 `SCHEDULED`（且合約 `READY`）、截止到期的 `OPEN`。每筆各自一個交易、先鎖 bond 再鎖 offering，重複執行沒有影響。
- M5 的 `CmtatSetupService` 在設定變 `READY` 的交易 commit 後發事件，`OfferingService` 收到就檢查是否該開放（不用等 cron）。

## 4. 開發流程

照 [DigiQuick 開發流程](digiquick-development-workflow.md) 第 6 節：

1. **開始前**：三個 repo `git fetch origin`，都從 `origin/v2/develop` 開 `v2/feature/m6-bond-subscription`（沿用 M1–M5 的分支命名）。
2. **api 先做**（約 6 人天）：
   1. migration、entity、`core/offering/` 模組（別名 `@@offering/*`，tsconfig 與 jest 都要加）。
   2. 純邏輯與單元測試：offering 狀態轉移、認購數量規則、投資人資格（D5）、時間窗。
   3. 服務：條件設定、排程開放與截止、手動截止、取消、認購建立／修改／取消（鎖順序：bond → offering → subscription）。
   4. guard、公開版與發行方版 DTO、resolver；檔案下載權限（D6）。
   5. listener cron 註冊；M5 `READY` 事件接上。
   6. 整合測試（Postgres，`OFFERING_IT_DATABASE_URL`，資料庫名稱以 `_it` 結尾）：見第 5 節。
   7. `api.graphql` 只加這次的型別（從產生的 schema 複製，M1–M5 同樣做法）。
3. **admin**（約 2 人天）：認購簿總覽頁（所有 bond 的 offering 狀態、期間、認購筆數與合計、對上限的比例），點進去看認購簿與變更紀錄；bond 列表狀態欄顯示 offering 狀態。用本機 API `yarn codegen`（只產生 M6 的型別），不手改 `utils/hooks/types.ts`。
4. **app**（約 8 人天＋D1 表單）：
   - 投資人：`pages/investor` 換掉 M2 的佔位頁：可認購債券列表、詳情（公開欄位、文件、認購條件、剩餘時間）、認購表單（數量提示最低量與遞增單位、預估應付金額）、我的認購（修改、取消）。資格過期時顯示原因、停用按鈕。
   - 發行方：bond 詳情加「認購條件」表單（D1、D2）與「發行進度／認購簿」頁（每位投資人明細、合計、對上限比例、手動截止、取消）。
   - `yarn codegen`；`AuthLayout` 依 `companyKind` 分流（M2 已有）。
5. **每個 repo commit 前**：`yarn lint` 與 CI 的 build（api：`yarn build main`、`yarn build listener`；app／admin：`yarn build`），前端 pre-commit 的 `eslint --max-warnings 0` 不可跳過。
6. **commit／push／開 PR 只在使用者要求時做**：三個 PR base 都是 `v2/develop`，說明互相連結、標明要一起合併；列出 migration `1789000007000-AddOfferings`、新的 `AdminAction`、環境變數（預期沒有）。
7. **不做**：合併 PR、推到 `develop`／`main`、打 tag、上正式環境。
8. 開發紀錄寫成 `digiquick-bond-cmtat-m6-dev-notes.md`（格式同 M1–M5），review 修正逐輪補上。

## 5. 測試計畫

| 層 | 內容 |
| --- | --- |
| 單元 | 狀態轉移表；數量規則（最低量、遞增、上限、非整數、負數、超長字串）；資格判斷（KYC、開戶、資格未通過、`validUntil` 昨天／今天／明天／空）；時間窗（開始前、剛好開始、剛好截止） |
| 整合（Postgres） | 合約 `READY` 且到開始時間 → 開放（cron、`READY` 事件、排程時已過開始時間三種路徑）；到截止時間 → `BOOK_CLOSED`；截止與最後一刻認購同時發生（截止後的認購一定被拒）；同一投資人同時送兩筆只成功一筆；修改與取消留 `SubscriptionChanges`；資格過期不能認購；取消 offering 一併取消認購；權限：投資人看不到別人的認購、看不到 `REVIEWING` 的 bond、看不到審核紀錄與 `ENCRYPTED` 文件，發行方看不到別家的認購簿 |
| 本機 HTTP | 用簽好的 token 打 GraphQL：投資人、另一家投資人、發行方、別家發行方、admin（有／沒有 `VIEW_OFFERINGS`）；文件下載依 D6 的結果 |
| 回歸 | M1–M5 整合測試、`yarn test`、三個 repo 的 build |
| 端對端 | 本機 api＋app＋admin（headless Chrome）：發行方設定條件 → 開放 → 兩家投資人認購、修改、取消 → 截止 → 發行方與 admin 看認購簿。M3、M4 有做，M5 沒做，M6 投資人畫面多，建議要做 |

## 6. 風險與注意

- **金額精度**：數量與金額不用 JavaScript `number`；`numeric` ↔ `Decimal`，GraphQL 用字串。
- **時間**：一律用 DB 的 `now()` 判斷開放與截止，cron 只負責推進狀態；前端倒數只是顯示。
- **資料外洩**：公開版 DTO 一定不要繼承 `AssetDto`；整合測試要涵蓋「投資人拿不到」的欄位。
- **M7 銜接**：`BOOK_CLOSED` 時認購簿就是分配的輸入，截止後不能再改；`SubscriptionChanges` 留給爭議時查。
- **合約仍在鏈上**：取消 offering 不動鏈上；之後要不要請 Aegis 停用（`DEACTIVATE`）另外決定。
