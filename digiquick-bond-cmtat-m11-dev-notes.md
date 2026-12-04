# DigiQuick bond 冷錢包 CMTAT：M11 通知與權限開發紀錄

- 日期：2026-12-04
- 依據：[M11 開發流程](digiquick-bond-cmtat-m11-dev-plan.md)（決定 D0–D14）、[整體改動說明](digiquick-bond-cmtat-vault-changes.md) 第 5、9 節，以及 M0–M10 開發紀錄裡排進 M11 的待辦
- 流程：[DigiQuick 開發流程](digiquick-development-workflow.md)
- Repo：`digiquick-api`、`digiquick-app`、`digiquick-admin`
- 分支：三個 repo 都是 `v2/feature/m11-notifications-permissions`，從 `origin/v2/develop` 開（api `3de9310`、app `7e8b611`、admin `1904d11`，已含 M10）
- Commit：api `35b6702 feat: notifications and permissions (M11)`、app `c3f5766 feat: live notifications over graphql-ws (M11)`、admin `b0b0675 feat: add and edit permissions; labels for every admin action (M11)`
- PR：[digiquick-api#64](https://github.com/DigitalAssetClearingServiceLimited/digiquick-api/pull/64)、[digiquick-app#139](https://github.com/DigitalAssetClearingServiceLimited/digiquick-app/pull/139)、[digiquick-admin#131](https://github.com/DigitalAssetClearingServiceLimited/digiquick-admin/pull/131)，base 都是 `v2/develop`，說明互相連結（三個要一起合併）
- 狀態：已開 PR。第一次審核找到 3 個合併阻擋問題，已修正（第 6 節），等待再審。lint、build、完整測試通過；後端用 GraphQL／WebSocket 實測，admin 權限頁與 APP 推送在 headless Chrome 實際操作過

M11 估算 7 人天：

| 項目 | 估算 | 結果 |
| --- | --- | --- |
| 通知後端（outbox、寄信 cron、事件、模板） | 3 | 完成（第 1 節） |
| 即時推送後端（subscription、pg NOTIFY） | 0.5 | 完成 |
| 權限後端（新權限項、查詢漏洞、權限管理） | 1 | 完成 |
| admin 權限管理頁 | 1 | 完成 |
| APP 即時推送 | 1.5 | 完成（只有提示與重新查詢，沒有通知中心；開發流程第 1 節「不做」） |

## 0. 決定

使用者要求直接開發到開 PR，D0–D14 由 AI 照開發流程第 2 節的「建議」採用，**沒有先問使用者**，review 時可以改。

實作跟開發流程不同的地方（開發流程已更新）：

| 項目 | 開發流程原本寫 | 實作 | 為什麼 |
| --- | --- | --- | --- |
| D12 補權限 | migration 直接補 | migration 把要補的記在 `PendingAdminActionGrants`，**main 啟動時**（`EvaluateService`）補一次並清空，然後發 `AccountUpdatedEvent` | Postgres 不能在加 enum 值的同一個交易裡使用新值，TypeORM 把所有 migration 放在同一個交易 |
| `dedupeKey` | `allocation-result:<id>` | `<事件>:<事件 id…>:<收件對象>`，收件對象是 `issuer`、`admin` 或 `investor-<id>` | 同一事件給多個對象時各自一筆 |
| 條款變更事件 | `TERMS_CHANGED` | `CONTRACT_CHANGED`（條款與資訊共用，內容寫是哪一種） | `SET_TERMS`、`SET_INFORMATION` 完成的處理相同 |
| §3.4 `adminActions` 查詢 | 新增 | 沒做 | 權限項就是 `AdminAction` enum，前端由 codegen 取得 |
| `permissions` 查詢 | 沒提 | 加上權限檢查（`VIEW_PERMISSIONS`、`MANAGE_PERMISSIONS`、`VIEW_ADMINS` 或 `MANAGE_ADMINS`） | 原本**完全沒有**檢查，未登入也能查；admin 使用者頁要列權限給人選，所以 `VIEW_ADMINS`、`MANAGE_ADMINS` 也可以 |

## 1. digiquick-api

### 資料（migration `1789000012000-AddNotifications`）

- `AdminAction` 加 `VIEW_INVESTORS`、`MANAGE_INVESTOR_KYC`、`SUBMIT_VAULT_REQUESTS`（`ADD VALUE IF NOT EXISTS`）。
- `PendingAdminActionGrants`（`action`、`grantedWith`）：四列，見上表 D12。
- `Notifications`：`kind`、`dedupeKey`（唯一）、`audience`（CHECK）、`companyId`（FK；`audience = 'ADMIN'` 時一定是 null，其他一定有，CHECK）、`assetId`（FK）、`params`（jsonb）、`status`（CHECK）、`attempts`、`nextAttemptAt`、`sentTo`（jsonb）、`lastError`、`sentAt`、時間。部分索引 `IDX_Notifications_pending`（`PENDING` 依 `nextAttemptAt`）。
- `down()`：刪兩張表；enum 值與已補的權限留著（補的列跟手動加的分不出來，同 M7–M10）。
- 初始權限（`evaluate-service.ts`）與 `insert-default-permissions.ts`：Super Admin、Executor 三個都有，Viewer 有 `VIEW_INVESTORS`。

### 程式（`core/notification/`）

- `models/notification.ts`（純邏輯）：事件、收件對象（`toIssuer`、`toInvestor(id)`、`toAdmin`）、`notificationKey`、重試間隔（1、5、15、60 分鐘，最多 5 次）、付款提醒日期判斷（香港日期，期限前 2 天到當天）、凍結比較 `freezeChanges`（只看投資人錢包；`isFrozen` 或 `frozenUnits` > 0 算凍結；第一次對帳不通知）。
- `models/notification-templates.ts`（純函式）：每種事件、每種收件對象的標題與內容；所有動態文字 HTML escape；數量千分位。
- `NotificationService.add(queryRunner, items)`：在呼叫者的交易裡找收件公司（發行方：bond 的公司；投資人：投資人的公司；找不到就 log warning 不寫）、`INSERT … ON CONFLICT DO NOTHING`、`pg_notify`。
- `NotificationSender`（listener）：`scan`（付款提醒、例外佇列）→ 逐筆 `FOR UPDATE SKIP LOCKED` 取待寄 → 收件地址（公司未刪除、已啟用、已驗證的客戶帳號；admin 用 `ADMIN_EMAIL_ADDRESS`）→ 查 bond 與公司名稱套模板（客戶 `createCustomerHtml`，每個地址換成「名字 of 公司」；admin `createAdminHtml`）→ 寄 → 更新狀態。`SendNotificationsCron` 在 `register-cron-jobs.ts` 註冊在冷錢包區塊外。
- `NotificationPubSub`（main）：專用 pg 連線 `LISTEN dq_notifications`（斷線每 5 秒重連），讀那一列、套標題，推給該公司的訂閱。`subscribe(companyId)` 回傳 async iterable。
- `subscription.notification-received.ts`：只給客戶帳號。`apps/main/src/configs/subscriptions.ts`：graphql-ws 的 `onConnect` 從 upgrade 的 cookie 驗證 token、非 development 檢查 Origin、token 到期關閉。
- 業務模組（各自在既有交易裡寫）：`offering-service`（開放、取消）、`allocation-service`（送審、核准、退回）、`settlement-service`（交付、逾期註銷）、`reconciliation-service`（發行、對帳不一致、凍結／解除）、`register-service`（Aegis 後台操作）、`lifecycle-change-service`（轉讓、條款與資訊變更、到期退回）、`redemption-service`（到期、贖回、付息）。
- `kyc-email-service.ts`：投資人公司改用 `createCustomerInvestorKycApprovedMail`（D10）。

### 權限

- `core/company/models/company-permissions.ts`：依公司種類決定要看哪個權限（發行方 `VIEW_COMPANIES`／`MANAGE_KYC`，投資人 `VIEW_INVESTORS`／`MANAGE_INVESTOR_KYC`）。
- 改的 resolver：`reviewCompany`、`startCompanyVaultOnboarding`（依公司種類）、`reviewInvestorEligibility`（`MANAGE_INVESTOR_KYC`）、`retryVaultRequest`、`resolveVaultRequestException`、`startCmtatContractSetup`、`restartCmtatContractSetup`（`SUBMIT_VAULT_REQUESTS`）、`companies`、`company`、`customers`、`customer`、`thirdPartys`、`thirdParty`、`application`、`destinationAddress`、`permissions`、`permission`；`Company.vaultOnboarding` 等欄位也接受 `VIEW_INVESTORS`。
- `PermissionService`：`create`（鎖表、名稱不分大小寫不可重複）、`update`（不能拿掉自己的 `MANAGE_PERMISSIONS`；發 `AccountUpdatedEvent` 給持有的 admin）、`applyPendingGrants`。`mutation.save-permission.ts`：`createPermission`、`updatePermission`。
- M2 的待辦（customer resolver 沒檢查 `companyKind`）：查過，建立資產走 `issuanceBlocker`、申請資產類別檢查 `isIssuer`，其他都檢查資產屬於自己的公司；不用改。

### GraphQL

- `subscription notificationReceived: PushedNotification`（id、kind、assetId、title、createdAt）、`enum NotificationKind`。
- `createPermission(name, actions)`、`updatePermission(id, name, actions)`。
- `api.graphql`：本機啟動 main 產生 schema 後，用 graphql-js 比對定義，只把 M11 的型別、欄位、enum 值與說明文字放進去（76 行）。產生的 schema 跟 repo 裡的還有其他既有落差（`CarbonCredit`、`Hydropower`、`CompanyDestinationAddress` 等），沒有動。

## 2. 前端

### digiquick-admin

- Permission 頁：有 `MANAGE_PERMISSIONS` 時「+ ADD NEW PERMISSION」與每列「EDIT」，視窗是名稱與分組勾選（`components/Permission/permissionGroups.ts`）。刪掉只 `console.log` 的 `PermissionAddBtn`。
- `en.json` 的 `permission` 補上所有權限項名稱（原本 M6 之後的權限項顯示代碼）。
- 新 hook `useSavePermission.ts`（`useCreatePermission`、`useUpdatePermission`）。

### digiquick-app

- `utils/hooks/client.ts`：`split`，subscription 走 `GraphQLWsLink`（lazy，只在瀏覽器），其他走 `HttpLink`（`credentials: 'include'` 照舊）。
- `components/NotificationListener.tsx`（`_app`）：已登入且公司 KYC 通過時訂閱，收到 toast 標題並 `refetchQueries({ include: 'active' })`。
- 新 hook `utils/hooks/subscriptions/useNotificationReceived.ts`。

### types.ts

- 兩個前端的 codegen 指向 dev API，dev API 還沒有 M11。做法：用 codegen 分別從 M11 之前與之後的 `api.graphql` 產生，只把兩者的差異套到 repo 的 `types.ts`，再 prettier。套用後的差異跟 codegen 產生的差異逐行相同（沒有手改型別內容）。M11 部署到 dev 後跑 `yarn codegen`，結果應該不變（除了既有落差）。

## 3. 測試

| 項目 | 結果 |
| --- | --- |
| api `yarn lint`、`tsc --noEmit`、`yarn build main`、`yarn build listener` | 通過（`lint --fix` 會順便改四個跟 M11 無關的檔案的格式，已還原，沒有 commit） |
| app、admin `yarn lint`、`yarn build`、pre-commit | 通過 |
| api 完整 `yarn test`（Node 16，所有 `*_IT_DATABASE_URL`） | 357 通過；需要 mockserver 的三個 suite 跳過 |
| mockserver 的三個 suite（Node 18，`VAULT_IT_MOCKSERVER_DIR=../mockserver`） | 57 通過 |
| 新單元測試 | `notification.spec.ts`、`permission-service.spec.ts` 13 個 |
| 新整合測試 `notification.integration.spec.ts` | 10 個：outbox rollback、dedupe、沒有公司的投資人不寫；收件帳號篩選與稱呼、escape；重試只寄沒寄到的、第 5 次 `FAILED`、`SKIPPED`；`SKIP LOCKED`；pg NOTIFY 只推到該公司、rollback 不推；啟動時補權限只一次（拿掉後不會再補）；權限管理的檢查 |
| 既有整合測試加的檢查 | lifecycle：整個 M6–M10 流程產生的通知種類（17 種）、每筆的收件公司正確、轉讓完成三方各一筆、分配結果的金額與期限；settlement：逾期註銷雙方、付款提醒只一次（5 天後的不提醒）、例外每次開啟一封 |
| M9 的 migration 測試 | 原本 undo 兩次（M10、M9），M11 加一個 migration 後改成三次 |
| 本機 main（GraphQL＋WebSocket） | 11 項通過：未登入查不到 `permissions`；建立、修改權限；不能拿掉自己的 `MANAGE_PERMISSIONS`；沒有 `VIEW_INVESTORS` 列不出投資人公司；客戶列不出所有客戶；其他 Origin 的 WebSocket 被拒；客戶收到推送；admin 不能訂閱 |
| headless Chrome | admin：新增權限 → EDIT 預先勾好 → 修改；APP：投資人登入後連上 WebSocket，寫入通知後跳出提示 |

實測找到並修掉的問題：

- `NotificationPubSub.subscribe` 回傳的物件只有 `next`／`return`／`throw`，沒有 `Symbol.asyncIterator`，graphql-js 拒絕（「Subscription field must return Async Iterable」）。整合測試直接呼叫 `next()` 所以沒測到；已修並在整合測試加上檢查。
- 整合測試的資料庫用 `url` 設定，pub/sub 的專用連線只讀 host／port 等欄位，連不上；改成也支援 `url`（並帶上 `ssl` 設定）。
- 只有 `MANAGE_PERMISSIONS` 的 admin 查不到權限清單，權限頁打不開；`permissions` 加上 `MANAGE_PERMISSIONS`。
- admin theme 的 body1 是 `text-align: justify`，長的權限項名稱排版很怪；勾選的名稱改成靠左。

## 4. 部署

- **沒有新的環境變數。**
- migration 啟動時自動執行；**不用跑 `grant-admin-actions.ts`**：main 啟動時自動補 D12 的權限（log：`Permission <id> granted <action> (M11 D12)`）。
- **ingress／load balancer 要允許 `/graphql` 的 WebSocket upgrade**（dev、stg 要確認）。不允許時 APP 照常運作，只是沒有即時推送。
- WebSocket 靠 cookie 驗證：APP 與 API 要同一個 site（目前都在 `aegiscustody.com` 下），非 development 只接受 `CUSTOMER_SITE_BASE_URL` 的 Origin。
- main 多一條資料庫連線（`LISTEN`）。
- 上線時已在付款期限 2 天內的分配會收到一次提醒；開著的例外會各寄一封告警。
- README 的 Deployment notes 已更新。

## 5. 待辦與注意

- **既有問題（沒有改）**：CORS 對任何 Origin 都回應並允許 credentials，登入 cookie 沒有 `SameSite`。WebSocket 有另外檢查 Origin；HTTP 的部分建議另外處理。
- admin 使用者頁的「Active User」欄用 `admins` 查詢（`VIEW_ADMINS`）；沒有這個權限的 admin 打開權限頁會看到一次「Permission error.」，是既有行為。
- 寄信第 5 次失敗後只 log error，沒有 admin 畫面可以看或重寄（開發流程第 6 節）。
- email 量：開放認購寄給所有合格投資人公司的每個帳號，投資人多時注意 Mailgun 額度。
- 沒做（開發流程第 1 節）：admin 的即時推送、APP 的通知中心、自訂要收哪些通知、刪除權限、依權限隱藏 admin 側邊欄。
- 測試用的本機資料庫 `digiquick_m11_*_it` 已刪除。

## 6. 審核修正（第一次審核，3 個合併阻擋問題）

| # | 問題 | 原因 | 修正 |
| --- | --- | --- | --- |
| 1 | 後台撤權可能漏掉其他登入工作階段與其他 API 實例 | 「帳號已變更」只記在收到 `AccountUpdatedEvent` 的那個 API 程序的記憶體，該帳號第一次請求重新簽發 token 後就清掉；其他工作階段、其他實例、重啟後都會繼續接受舊權限的 token | 新欄位 `Accounts.sessionVersion`（併進 M11 的 migration），token 帶 `sv`。改權限（`updatePermission`、啟動時補權限）在**同一個交易**把持有該權限的 admin 的版本 +1。**每個請求**讀一次帳號（主鍵查詢）：已刪除或已停用 → 拒絕並清 cookie；版本不同 → 從資料庫重新簽發。拿掉 `AccountUpdatedEvent` 與記憶體清單；刪除帳號靠每次請求的檢查 |
| 2 | 通知 WebSocket 也接受查詢和寫入，且只在握手時檢查身分 | graphql-ws 預設執行任何 operation，context 沿用握手時的 payload | WebSocket **只接受 subscription**（`onSubscribe` 拒絕 query／mutation，`execute` 也換成一律回錯誤）。每個 subscription 開始時再檢查一次帳號（不通過：回錯誤並以 4403 關閉連線）；resolver 在**每則推送前**檢查帳號仍有效且仍屬於同一家公司，否則結束訂閱、不送出那一則 |
| 3 | token 到期後前台不會恢復即時通知 | 伺服器用 4401 關閉，graphql-ws 用戶端（APP 鎖定的 5.11.3）把 4401 當成致命錯誤，不重試 | 改用 4403（用戶端會重試，用 HTTP 已更新的 cookie 重新連線並重新訂閱）。APP：訂閱仍然結束時（被拒、重試用完），登入狀態下 1 分鐘後重新訂閱 |

測試：

- `apps/main/src/configs/subscriptions.spec.ts`（新，5 個）：真的 WebSocket 伺服器與 graphql-ws 用戶端。query、mutation 被拒且沒有執行；帳號停用後新的 subscription 被拒、連線以 4403 關閉；token 到期以 4403 關閉，用戶端換新 cookie 自動重連並繼續收到事件（把關閉碼改回 4401 時這個測試失敗）；其他 Origin、沒有客戶身分被拒。
- `notification-pub-sub.spec.ts`（新，2 個）：每則推送前的檢查。
- 通知整合測試加 1 個（Postgres）：兩個 API 實例（各自的 `TokenManager`）、同一個 admin 的兩個工作階段；改權限後四種組合都拿到新權限，新 token 之後不再重新簽發；撤權同樣生效；刪除的 admin、停用的客戶在兩個實例都被拒。權限管理測試改成檢查 `sessionVersion`（被拒絕的修改不會 +1）。
- 本機 main 用 APP 鎖定的 graphql-ws 5.11.3 實測 14 項：兩個工作階段授權、撤權都生效；WebSocket 上的 query、mutation 被拒；停用後推送不送出、訂閱結束、舊連線不能再訂閱；token 到期 4403 關閉後自動重連並收到下一則推送。先前的 11 項實測也重跑通過。
- 完整測試、三個 repo 的 lint 與 build：見 PR。

注意：每個帶 token 的請求多一次主鍵查詢（`Accounts` left join `Customers`）。
