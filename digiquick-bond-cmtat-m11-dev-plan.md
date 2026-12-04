# DigiQuick bond 冷錢包 CMTAT：M11 通知與權限開發流程

- 日期：2026-12-04
- 依據：[開發功能與工時估算](digiquick-bond-cmtat-dev-estimate.html) 的 M11、[整體改動說明](digiquick-bond-cmtat-vault-changes.md) 第 5、9 節，以及 M0–M10 開發紀錄裡排進 M11 的待辦（見第 1 節最後）
- 流程：[DigiQuick 開發流程](digiquick-development-workflow.md)（第 6 節 AI 規則）
- Repo：`digiquick-api`、`digiquick-app`、`digiquick-admin`
- 基準：`origin/v2/develop`（api `3de9310`、app `7e8b611`、admin `1904d11`，已含 M10：三個 M10 PR 在 2026-12-03 合併）
- 狀態：已開發、測試完，PR 待 review。使用者要求直接開發到開 PR，第 2 節的決定由 AI 照「建議」採用（沒有先問使用者），review 時可以改。結果與跟本文件不同的地方見 [M11 開發紀錄](digiquick-bond-cmtat-m11-dev-notes.md)

M11 把 M6–M10 的業務事件通知到人：發行方與投資人收 email，APP 開著時即時收到推送並更新畫面；admin（營運信箱）收待辦與告警。權限方面補上新的 `AdminAction`、讓權限管理頁能新增與修改權限，並修掉 M0 起累積的「只檢查有登入」查詢。

估算 7 人天（後端 4.5、admin 1、APP 1.5）：

| 項目 | 估算 | 內容 |
| --- | --- | --- |
| email 模板 | 3 | KYC 通過、開放認購、分配結果、分配退回、付款提醒、逾期註銷、已交付、付息、贖回、凍結 |
| 即時推送 | 2.5（後端 1、APP 1.5） | 狀態推進時用 graphql-ws 推給發行方與投資人 |
| admin 權限項 | 1.5（後端 0.5、admin 1） | 新 `AdminAction` 加進權限管理頁 |

估算沒有涵蓋的：轉讓通知（M10 留下）、admin 告警信（M1、M9 留下）、M0 的查詢權限漏洞（約 0.5–1 人天）。

## 1. 範圍

**做**：

- **email（發行方、投資人）**：第 3.2 節的事件。寄給該公司所有可用的客戶帳號（機構的所有員工看到同一份，改動說明第 5 節）。
- **email（admin）**：寄到既有的營運信箱（`ADMIN_EMAIL_ADDRESS`）：待覆核的分配、待核准的轉讓、待覆核的條款與資訊變更、例外佇列（M1）、對帳不一致與 Aegis 後台操作（M9）。
- **即時推送**：GraphQL subscription（graphql-ws）。APP 登入後連線，收到通知時跳提示並重新查詢畫面上的資料。
- **權限**：新增 `VIEW_INVESTORS`、`MANAGE_INVESTOR_KYC`、`SUBMIT_VAULT_REQUESTS`，套到對應的 resolver；權限管理頁顯示所有權限項、可以新增與修改權限。
- **查詢權限漏洞**：M0 列出的只掛 `@ReadAuth()`（任何登入者都能查）的查詢。

**不做**：

- admin 後台的即時推送、APP 內的通知中心（歷史通知列表）、使用者自訂要收哪些通知。
- 簡訊、Slack 等其他管道。
- 刪除權限（權限管理頁只新增與修改）。
- 依權限隱藏 admin 側邊欄的項目。
- 既有 TokenFactory 資產的 email（照舊）。

M0–M10 排進 M11 的待辦與處理：

| 來源 | 待辦 | M11 |
| --- | --- | --- |
| M0 | `query.customer.ts`、`query.third-party.ts`、`query.application.ts`、`query.destination-address.ts`、`query.company.ts` 等只掛 `@ReadAuth()` | 修（D13） |
| M1 | 例外佇列用 `VIEW_WALLETS`／`MANAGE_WALLETS`；例外要不要寄信給 admin | `SUBMIT_VAULT_REQUESTS`（D11）；寄信（D7） |
| M2 | 直接用 `payload.companyId` 的 customer resolver 沒檢查 `companyKind` | 已檢查：建立資產走 `issuanceBlocker`、申請資產類別檢查 `isIssuer`，其他都檢查資產屬於自己的公司；投資人沒有資產，碰不到。不改 |
| M3 | `MANAGE_INVESTOR_KYC` | 做（D11） |
| M4、M5 | bond 覆核、CMTAT 發行專用權限 | 覆核照舊 `MANAGE_ASSETS`；CMTAT 重新建立改 `SUBMIT_VAULT_REQUESTS`（D11） |
| M6–M8、M10 | 開放認購、分配結果、付款提醒、逾期註銷、已交付、轉讓、付息、贖回的 email | 做 |
| M9 | 告警只有 log | 寄信（D7） |

## 2. 開發前的決定

使用者要求直接開發，以下全部照「建議」，在開發紀錄第 0 節列出，review 時可以改。

| # | 問題 | 決定（建議） | 為什麼 |
| --- | --- | --- | --- |
| D0 | **分支** | 三個 repo 從 `origin/v2/develop` 開 `v2/feature/m11-notifications-permissions`；文件從 `docs/m10-bond-lifecycle` 開 `docs/m11-notifications-permissions` | M10 已合併；文件 PR 疊在 M10 文件 PR 上 |
| D1 | **通知怎麼產生** | 新表 `Notifications`（outbox）：業務交易裡寫一列（事件、收件對象、內容參數），**跟業務資料一起 commit**；`dedupeKey` 唯一（`<事件>:<事件 id>:<收件對象>`，例如 `ALLOCATION_RESULT:12:investor-3`），重複寫入會被忽略 | 業務成功才通知、rollback 就沒有通知；webhook 與 cron 同時處理同一結果時只會有一封。寄信失敗不影響業務 |
| D2 | **寄給誰** | 收件對象是「公司」或「admin」。公司：寄信當下該公司所有未刪除、已啟用、已驗證 email 的客戶帳號，每個地址各寄一封；admin：`ADMIN_EMAIL_ADDRESS` | 機構的所有員工看到同一份（改動說明第 5 節）；分開寄避免員工互看地址。既有 KYC 信只寄公司主帳號，M11 的信不沿用 |
| D3 | **怎麼寄** | listener 新 cron「Send Notifications」（沿用 `VAULT_RECONCILE_CRON_TIME`，不加環境變數；不需要冷錢包設定也會註冊）：每次取最多 50 筆待寄（`FOR UPDATE SKIP LOCKED`），逐一寄出；失敗的重試，間隔 1、5、15、60 分鐘，第 5 次失敗改成 `FAILED` 並 log error。已寄過的地址記在 `sentTo`，重試只寄沒寄到的 | 在 listener 一個地方寄，main 不用等 Mailgun；`SKIP LOCKED` 讓多個 listener 也不會重複寄 |
| D4 | **內容怎麼組** | 寫入時只存事件參數（數量、金額、期限、原因）；寄出時才查 bond 名稱、公司名稱並套模板。模板英文（同既有 email），沿用 `createCustomerHtml`／`createAdminHtml`；動態文字一律 HTML escape | 沿用既有樣式；公司名稱、原因是使用者輸入的 |
| D5 | **付款提醒** | 同一個 cron 掃描：已核准、未付款、分配數量 > 0 的分配，付款期限（香港日期）在今天到 2 天後之間 → 每筆分配提醒一次（`PAYMENT_REMINDER:<allocationId>:investor-<id>`） | 分配結果信已經寫了金額與期限；期限前再提醒一次。上線時已在期限內的也會收到一次 |
| D6 | **凍結** | 對帳（M9）存檔時，和同一檔 bond 上一次成功的對帳比較每個投資人錢包：`isFrozen` 或 `frozenUnits` 由無變有 → 通知投資人與發行方「凍結」，由有變無 → 「解除凍結」 | Aegis 後台事件只有發行方的 client，沒有錢包和數量（M9 D6）；對帳才知道是誰被凍結 |
| D7 | **admin 信** | 待覆核的分配（送出時）、待核准的轉讓（申請時）、待覆核的條款與資訊變更（提出時）、Aegis 後台操作完成（M9）、對帳不一致（只在上一次不是不一致時寄，避免每小時一封）、例外佇列（cron 掃描開著的例外，每次開啟一封） | M1、M9 留下的告警；營運要處理的待辦 |
| D8 | **即時推送** | GraphQL subscription `notificationReceived`（graphql-ws，同一個 `/graphql` 路徑）。連線時用 `token` cookie 驗證，只接受客戶帳號（發行方、投資人），token 到期時關閉連線（APP 會重新連線）。推送內容：通知 id、事件、bond id、標題、時間；APP 收到後跳提示並重新查詢畫面上的資料 | 推送只當「有東西變了」的訊號，資料仍由原本的查詢取得，權限不會繞過 |
| D9 | **listener 的事件怎麼推到 main** | 寫 `Notifications` 時在同一個交易 `pg_notify('dq_notifications', id)`；main 用一條專用連線 `LISTEN`，收到後讀那一列推給對應公司的連線 | listener 與 main 是不同的程序；Postgres 的 NOTIFY 只在 commit 後送出，不用加 Redis 等服務 |
| D10 | **KYC 通過** | 既有的 `KycApprovedEvent` 信照舊；投資人公司改用投資人版內容（可以開始認購，不列資產類別） | 既有的信列「申請的資產類別」，投資人沒有 |
| D11 | **新 `AdminAction`** | `VIEW_INVESTORS`：admin 看投資人公司（`companies`、`company`）；`MANAGE_INVESTOR_KYC`：投資人公司的 KYC 審核、投資人資格審核、投資人開戶（原本 `MANAGE_KYC`）；`SUBMIT_VAULT_REQUESTS`：例外佇列重送與關閉（原本 `MANAGE_WALLETS`）、CMTAT 合約重新建立（原本 `MANAGE_ASSETS`）。改動說明第 5 節的其他四個（`VIEW_OFFERINGS`、`MANAGE_OFFERINGS`、`MANAGE_ALLOCATIONS`、`CONFIRM_PAYMENTS`）M6–M8 已加 | 改動說明第 5 節 |
| D12 | **既有 admin 會不會失去權限** | migration 加 enum 值，並把新權限項加給**已有對應舊權限項**的權限（實作：Postgres 不能在加 enum 值的同一個交易裡使用它，所以 migration 把要補的記在 `PendingAdminActionGrants`，main 啟動時補一次並清空，見開發紀錄）（有 `VIEW_COMPANIES` → 加 `VIEW_INVESTORS`；有 `MANAGE_KYC` → 加 `MANAGE_INVESTOR_KYC`；有 `MANAGE_WALLETS` 或 `MANAGE_ASSETS` → 加 `SUBMIT_VAULT_REQUESTS`）。之後由營運在權限管理頁調整 | M7–M10 的新權限是新功能，不指派沒關係；M11 是把既有功能移到新權限，不指派的話上線後就有人不能用 |
| D13 | **查詢權限漏洞** | `customers`：只給 admin `VIEW_COMPANIES`（原本任何客戶都能列出所有客戶）；`customer(id)`：admin `VIEW_COMPANIES` 或同公司的客戶；`thirdPartys`、`thirdParty(id)`：admin `VIEW_COMPANIES`；`application(id)`：admin `VIEW_COMPANIES`；`destinationAddress(id)`：admin `VIEW_WALLETS`；`company(id)`：admin（發行方要 `VIEW_COMPANIES`、投資人要 `VIEW_INVESTORS`）或自己的公司 | 前端都只用到上面允許的情況（已搜尋 app、admin） |
| D14 | **權限管理** | 新 mutation `createPermission(name, actions)`、`updatePermission(id, name, actions)`（`MANAGE_PERMISSIONS`）：名稱不可重複、至少一個權限項；不能拿掉自己權限的 `MANAGE_PERMISSIONS`（避免沒有人能管理）。修改後，持有該權限的 admin 在下一次請求時拿到新的權限（既有的 `AccountUpdatedEvent`）。admin 頁：所有權限項的名稱、分組勾選的新增與修改視窗（取代現在沒有作用的「ADD NEW PERMISSION」） | 估算的「加進權限管理頁」；現在權限只能用 script 改 |

## 3. 設計

### 3.1 資料（migration `1789000012000-AddNotifications`）

| 表 | 重點欄位 |
| --- | --- |
| `Notifications` | `kind`、`dedupeKey`（唯一）、`audience`（`ISSUER`、`INVESTOR`、`ADMIN`）、`companyId`（收件公司；admin 為 null）、`assetId`、`params`（jsonb）、`status`（`PENDING`、`SENT`、`FAILED`、`SKIPPED`）、`attempts`、`nextAttemptAt`、`sentTo`（已寄地址）、`lastError`、`sentAt`、`createdAt` |

- `AdminAction` 加 `VIEW_INVESTORS`、`MANAGE_INVESTOR_KYC`、`SUBMIT_VAULT_REQUESTS`，並依 D12 補給既有權限（`PendingAdminActionGrants`，main 啟動時套用）；`down()` 刪掉 `Notifications` 與 `PendingAdminActionGrants`，已補的權限與 enum 值留著（同 M7–M10；補的列和手動加的分不出來）。
- 初始權限（`evaluate-service.ts`）與 `insert-default-permissions.ts` 加上。

### 3.2 事件

| 事件 | 時機（寫入的地方） | 收件 |
| --- | --- | --- |
| `KYC_APPROVED` | 既有（D10） | 公司 |
| `OFFERING_OPENED` | 認購開始（M6 `openIfDue`） | 發行方；所有合格的機構投資人 |
| `OFFERING_CANCELLED` | 發行方取消（M6 `cancel`） | 有有效認購的投資人 |
| `ALLOCATION_SUBMITTED` | 發行方送覆核（M7） | admin |
| `ALLOCATION_RETURNED` | admin 退回（M7） | 發行方（附原因） |
| `ALLOCATION_RESULT` | admin 核准（M7） | 每位認購的投資人（分配數量、應付金額、付款期限；分配 0 也通知）；發行方 |
| `PAYMENT_REMINDER` | cron（D5） | 投資人 |
| `ALLOCATION_CANCELLED` | 逾期註銷（M8 `cancelUnpaid`） | 投資人；發行方 |
| `DELIVERED` | mint 批次完成（M8） | 每位投資人（交付數量）；發行方 |
| `BOND_ISSUED` | `SETTLING → ISSUED`（M9） | 發行方 |
| `TRANSFER_REQUESTED` | 投資人申請（M10） | admin |
| `TRANSFER_REJECTED` | admin 退回、到期退回（M10） | 轉出的投資人 |
| `TRANSFER_COMPLETED`、`TRANSFER_FAILED` | `BURN_AND_MINT` 結果（M10） | 完成：轉出、轉入的投資人與發行方；失敗：轉出的投資人 |
| `CONTRACT_CHANGE_PROPOSED` | admin 提出條款或資訊變更（M10） | admin |
| `CONTRACT_CHANGED` | `SET_TERMS`／`SET_INFORMATION` 完成（M10） | 發行方 |
| `COUPON_PAID` | 記錄付息（M10） | 每位持有人（金額）；發行方 |
| `BOND_MATURED` | 到期（M10） | 發行方；持有人 |
| `REDEEMED` | 銷毀批次完成（M10） | 每位被銷毀的持有人（數量、本金）；發行方 |
| `FROZEN`、`UNFROZEN` | 對帳（D6） | 投資人；發行方 |
| `VAULT_OPERATION` | Aegis 後台操作完成（M9） | admin |
| `RECONCILIATION_MISMATCH` | 對帳不一致（D7） | admin |
| `VAULT_EXCEPTION` | cron 掃描（D7） | admin |

### 3.3 程式（新模組 `core/notification/`）

- `NotificationService.add(queryRunner, items)`：在呼叫者的交易裡 `INSERT … ON CONFLICT ("dedupeKey") DO NOTHING` 並 `pg_notify`。只依賴資料庫，不依賴其他業務模組（避免循環依賴）。
- `NotificationSender`（listener cron）：掃描（付款提醒、例外佇列）→ 取待寄 → 查收件地址與 bond、公司名稱 → 套模板 → 寄信 → 更新狀態。
- `notification-templates.ts`（純函式）：每種事件的主旨與內容；單元測試。
- `NotificationPubSub`（main）：`LISTEN dq_notifications`，轉成各公司的 async iterator；`NotificationResolver.notificationReceived`。
- `apps/main` 的 GraphQL 設定加 `subscriptions: { 'graphql-ws': { onConnect } }`，`onConnect` 從 cookie 驗證 token 放進 context。
- 業務模組在既有交易裡呼叫 `add`（第 3.2 節的時機）。

### 3.4 GraphQL

| | 誰 | 說明 |
| --- | --- | --- |
| `subscription notificationReceived` | 客戶 | D8 |
| `createPermission(name, actions)`、`updatePermission(id, name, actions)` | admin `MANAGE_PERMISSIONS` | D14 |
| `permissions`、`permission(id)` | admin `VIEW_PERMISSIONS`、`MANAGE_PERMISSIONS`、`VIEW_ADMINS` 或 `MANAGE_ADMINS` | 原本沒有檢查權限，任何人（包括未登入）都能查 |

草案的 `adminActions` 查詢沒有做：權限項清單就是 `AdminAction` enum，前端由 codegen 取得。

## 4. 開發流程

照 [DigiQuick 開發流程](digiquick-development-workflow.md) 第 6 節：

1. **開始前**：三個 repo `git fetch origin`，從 `origin/v2/develop` 開 `v2/feature/m11-notifications-permissions`。
2. **api 先做**：
   1. migration、entity、`AdminAction`。
   2. 模板（純函式）與單元測試。
   3. `NotificationService`、sender cron、各業務模組的寫入點。
   4. subscription 與 pub/sub。
   5. 權限：新權限項套到 resolver、查詢漏洞、權限管理 mutation。
   6. 整合測試（Postgres），見第 5 節。
   7. `api.graphql` 只加這次的型別。
3. **admin**：權限管理頁（權限項名稱、新增與修改視窗）。`yarn codegen`。
4. **app**：Apollo client 加 graphql-ws link（subscription 走 WebSocket），登入後的 layout 訂閱 `notificationReceived`，收到就跳提示並重新查詢。`yarn codegen`。
5. **每個 repo commit 前**：`yarn lint` 與 CI 的 build，前端 pre-commit 不可跳過。
6. **commit／push／開 PR**（使用者已要求）：三個 PR base 都是 `v2/develop`，說明互相連結、標明要一起合併；列出 migration、新的 `AdminAction`（migration 已補給既有權限）、部署要注意的 WebSocket；沒有新的環境變數。
7. **不做**：合併 PR、推到 `develop`／`main`、打 tag、上正式環境。
8. 開發紀錄寫成 `digiquick-bond-cmtat-m11-dev-notes.md`。

## 5. 測試計畫

| 層 | 內容 |
| --- | --- |
| 單元 | 每種事件的模板（主旨、內容、escape）；重試間隔；付款提醒的日期判斷；凍結比較 |
| 整合（Postgres） | outbox：業務 rollback 不留通知、`dedupeKey` 重複不寫；sender：收件地址（刪除、未啟用、未驗證的帳號不寄）、失敗重試只寄沒寄到的、第 5 次 `FAILED`、`SKIP LOCKED`；M6–M10 的流程各自產生第 3.2 節的通知；付款提醒只一次；凍結與解除；例外佇列與對帳不一致只寄一次；pg NOTIFY 送到 main 的 pub/sub；權限：新權限項、migration 補權限、查詢漏洞（用 token 打 GraphQL）、權限管理的檢查 |
| 回歸 | 完整 `yarn test`（含 M1–M10）、三個 repo 的 build |
| 畫面 | headless Chrome：權限管理頁新增與修改；APP 收到推送後提示並更新 |

## 6. 風險與注意

- **WebSocket**：部署的 ingress／load balancer 要允許 `/graphql` 的 WebSocket upgrade（dev、stg 要確認）；不允許時 APP 照常運作，只是沒有即時推送。
- **email 量**：開放認購寄給所有合格投資人，每家公司每個帳號各一封；投資人很多時要注意 Mailgun 的額度。
- **通知只寄一次**：`dedupeKey` 讓同一事件只寄一次；如果業務流程重來（例如分配退回後重送、再核准），新的事件 id 不同，會再寄。
- **寄信失敗**：第 5 次失敗後只 log error，`Notifications` 留著紀錄；沒有 admin 畫面可以重寄。
- **權限變更生效時間**：修改權限後，該權限的 admin 下一次請求才拿到新 token；listener 不受影響。
