# DigiQuick bond 冷錢包 CMTAT：投資人外部地址登記與提領開發流程

- 日期：2026-12-07
- 依據：[串接指南 v0.12](digiquick-integration-guide-v0.12.md) §1.4、§5.2、§7.1、§7.2 ⑤⑥、§7.3 ⑪、§7.4、§7.6、§11、§12（Dev 開放範圍以 v0.12 為準）；[串接指南 v0.10](digiquick-integration-guide-v0.10.md) 對照；[整體改動說明](digiquick-bond-cmtat-vault-changes.md) 第 2 節（首發只用託管錢包）；M1、M3、M9、M10、M11 開發紀錄
- 規格：[SPEC v0.10](cold-wallet-open-api-SPEC-v0.10.md)（2026-12-07 加入）。第 1–7 節寫的時候只依指南，第 0 節列出之後的決定與依 SPEC 更正的地方，兩者不一致時以第 0 節為準
- 流程：[DigiQuick 開發流程](digiquick-development-workflow.md)（第 6 節 AI 規則）
- Repo：`digiquick-api`、`digiquick-app`、`digiquick-admin`、`mockserver`
- 基準：`origin/v2/develop`（api `8cda0e9`，已含 M1–M11 與依指南 v0.11 的修改；app `adebebe`、admin `2aa2129`）
- 狀態：A 期已合併到 `v2/develop`（[API #66](https://github.com/DigitalAssetClearingServiceLimited/digiquick-api/pull/66)、[APP #140](https://github.com/DigitalAssetClearingServiceLimited/digiquick-app/pull/140)、[後台 #132](https://github.com/DigitalAssetClearingServiceLimited/digiquick-admin/pull/132)）。B 期提領仍在規劃。**只開放投資人**（見第 0 節）。D3、D8、D10、D11 已由使用者確認，D3 上線前仍待合規確認。

投資人的 bond 代幣預設放在 Aegis 替他建的託管錢包。A 期讓投資人登記**自己的外部地址**（自行保管），再加進託管錢包的提領白名單。B 期規劃接上提領、外部持倉對帳、付息與贖回。

分兩期：

| 期 | 內容 | 冷錢包 API | Aegis Dev 開放 |
| --- | --- | --- | --- |
| A | 外部地址登記 | ⑤ `POST /v1/clients/{investorId}/whitelisted-wallets`、⑥ `POST …/wallets/{walletId}/whitelisted-wallets` | Step 2（2026-12-04 已上 Dev）；測試憑證在 Step 2、3 一起交付時才給 |
| B | 提領 | ⑪ 發行方 `BATCH_SET_ALLOWLIST`（對象 `{ whitelistedWalletId }`）、`POST /v1/clients/{investorId}/withdrawals` | Step 4（CMTAT 與提領）；提領的 gas 由 Aegis 補，要先完成[入金申報](digiquick-bond-cmtat-deposit-declaration-dev-plan.md) |

## 0. 2026-12-07 的決定與更正

使用者決定（依序）：

1. **gas 由 Aegis 補**（包括投資人託管錢包提領要用的 CFX）。
2. **發行方不允許提領到自己的地址**，也不把代幣發行、轉讓到發行方的外部地址。
3. **投資人可以提領到自己的地址。**（同日稍早曾決定投資人也不允許，已改回。）

依 [SPEC v0.10](cold-wallet-open-api-SPEC-v0.10.md) 更正與補充：

- **發行方與投資人用同一隻 API**：登記外部地址（端點 9）、加入提領白名單（端點 7）、提領（端點 14）都不限 kind，只要求 `owner = SELF`（§3.5.5、A18）。指南 §7.2 ⑤ 只寫「投資人自己的地址」，範圍比 SPEC 窄。DQ 只開放投資人是**產品決定**，不是 API 的限制，所以 D2 要在 DQ 這邊擋發行方（`CompanyGuard`），不能靠 Aegis 擋。
- **SPEC 裡外部地址的用途與結論**：

  | 用途 | SPEC | 結論 |
  | --- | --- | --- |
  | 投資人提領到自己的地址 | §3.5.9 | **做**（B 期） |
  | 發行方提領到自己的地址 | 端點 14、§3.5.9 | 不允許 |
  | 發行方把代幣 mint、`BURN_AND_MINT` 到投資人的 SELF 外部地址 | A7、§4.10 | 不做：代幣一律先進託管錢包，投資人要自行保管就提領 |
  | 以發行方自己的外部地址作為 CMTAT 對象 | A7、§4.10 | 不允許 |
  | 對投資人 SELF 地址 `BATCH_BURN`（到期贖回）、`BATCH_SET_ALLOWLIST` | §4.11、§7.5 | **做**（D10、D11，提領後的部位要能贖回） |
  | 申報入金的來源 | §3.5.11 | 不用：`whitelistedWalletId` 是選填；Aegis 補的 gas 來源不屬於客戶，不能登記成 SELF 外部地址（A18） |

- **D1 時程改**：入金申報的契約已在 SPEC v0.10 §3.5.11 定義，B 不用再等規格；但 B 依賴[入金申報](digiquick-bond-cmtat-deposit-declaration-dev-plan.md)（投資人託管錢包的 CFX 要申報才能付提領的 gas），順序是 **A → 入金申報 → B**。入金申報本來就要在 Step 4 前完成，A 和入金申報可以同時做。
- **D12 改**：gas 由 Aegis 補；投資人託管錢包收到的 CFX 由入金申報自動申報（入金申報 D2 已一併修改）。B 的核准視窗照樣顯示託管錢包 CFX，`INSUFFICIENT_GAS_FEE` 進例外佇列並通知 admin 請 Aegis 補幣。
- **⑤ 的欄位**：SPEC §3.5.5 只收 `referenceId`、`name`、`network`、`address`，`address` 是 `0x` 加 40 個十六進位字元；`name` 沒有另外寫長度，照 §3.5.3 的文字規則（去空白後 1–200 字）實作，mock 的上限 100 要一起改。
- **D9 補**：⑤ 在正式環境套用 STRICT KYT（§4.6）：沒有分數、`UNDETERMINED`、供應商錯誤都是 `502 KYT_UNAVAILABLE`，KYT 結果快取 5 分鐘。
- **Step 5 驗收**：SPEC Step 5 驗收 3 要 DQ 以自己的憑證跑到「SELF 提領及到期贖回」，投資人提領開放後與產品一致。
- 第 6 節第 2、3 題已有答案（gas 由 Aegis 補；SPEC 已提供）。

使用者確認的第 2 節決定（2026-12-07）：

| # | 決定 | 備註 |
| --- | --- | --- |
| D3 | 由投資人聲明、admin 審核，不做簽章證明 | 屬合規問題，**開發可以先照這個做，上線前請合規同事確認**；如果合規要收證明文件，再加上傳 |
| D8 | **不加環境開關**，拿掉 `VAULT_EXTERNAL_ADDRESS_ENABLED`。收到 `KYT_NOT_AVAILABLE_FOR_NETWORK` 時把地址標成 `FAILED`，投資人與 admin 看得到原因 | 指南 v0.12 §13：正式環境的 Open API 要在 Conflux KYT 接上後才提供，DQ 拿到正式連線時 KYT 應已接上；V2 也還沒上正式環境 |
| D10 | 提領由 admin 核准（`MANAGE_LIFECYCLE`），發行方不參與核准；⑪ 由系統自動以發行方 client 送出 | 發行方會收到 `WITHDRAWAL_COMPLETED` 通知（D13） |
| D11 | 付息照算給同一位投資人（外部地址的部位併入該投資人的持倉）；到期贖回直接對外部地址 `BATCH_BURN` | 照建議 |
| — | 代幣不直接發行或轉讓到外部地址，一律先進託管錢包；投資人要自行保管就提領 | M7、M8、M10 的 allowlist、mint、`BURN_AND_MINT` 對象維持只有託管錢包 |

---

估算 12.5 人天（後端 7.5、APP 2.5、admin 2.5）：

| 項目 | 期 | 估算 | 內容 |
| --- | --- | --- | --- |
| 外部地址資料、意圖、⑤⑥ 結果套用 | A | 2.5 | migration、`ExternalAddressService`、`syncIntent`、錯誤處理（KYT、`WALLET_UNCHANGED`） |
| 外部地址 GraphQL 與通知 | A | 1 | 投資人登記、撤回；admin 審核、停用；4 種通知 |
| APP 外部地址頁 | A | 1 | 列表、新增、進度與被拒原因 |
| admin 外部地址審核 | A | 1 | 待審列表、審核視窗、請求進度（沿用 `VaultRequests` 元件） |
| 提領流程 | B | 2.5 | `LifecycleChangeKind.WITHDRAWAL`、⑪ 後提領、可提數量檢查、登記冊分錄 |
| 登記冊與對帳支援外部地址 | B | 1.5 | `RegisterEntries.walletKind`、對帳比對 `INVESTOR_EXTERNAL`、贖回 `BATCH_BURN` 對外部地址 |
| APP 提領 | B | 1.5 | 持倉頁「Withdraw」、進度 |
| admin 提領核准 | B | 1.5 | 生命週期頁加提領、核准視窗顯示 gas 餘額 |

估算沒有涵蓋：入金申報（另見[入金申報開發流程](digiquick-bond-cmtat-deposit-declaration-dev-plan.md)），個人投資人（第二階段）。

## 1. 範圍

**做**：

- **A 外部地址**：已完成開戶的機構投資人在 APP 登記外部地址 → admin 審核 → 系統依序送 ⑤⑥ → 地址可用。投資人看得到每個地址的狀態與被拒原因；admin 可以停用地址（只在 DigiQuick 端，見 D7）。
- **B 提領**：投資人選 bond、數量、可用的外部地址申請提領 → admin 核准 → 地址還不在該檔代幣的 allowlist 時先送 ⑪ → 送提領 → 完成後登記冊把部位從託管錢包移到外部地址。
- 外部地址上的部位：對帳、付息、到期贖回都要涵蓋（D11）。
- 通知（M11 的 outbox）、admin 權限沿用既有權限項（D14）。
- `KYT_UNAVAILABLE` 至少隔 5 分鐘重送（v0.12 §11），改 `core/vault/models/vault-policy.ts`。

**不做**：

- 個人投資人（第二階段才有個人投資人帳號）、發行方的外部地址。
- 從外部地址轉回託管錢包（入金）、外部地址之間或外部地址對其他投資人的轉讓（M10 的轉讓只限託管錢包之間）。
- 在 Aegis 端刪除外部地址或移出提領白名單：指南沒有這個 API（第 6 節第 1 題）。
- 地址持有權的鏈上簽章證明（D3）。
- 環境開關：不加（D8）。正式環境在 Conflux KYT 接上前不會提供 Open API；萬一收到 `KYT_NOT_AVAILABLE_FOR_NETWORK`，地址標成 `FAILED` 並顯示原因（D9）。

## 2. 開發前的決定

| # | 問題 | 建議 | 為什麼 |
| --- | --- | --- | --- |
| D0 | **分支** | A：三個 repo 從 `origin/v2/develop` 開 `v2/feature/external-address`；B：A 合併後開 `v2/feature/withdrawal`。文件從 `origin/main` 開 `docs/external-address-withdrawal` | 兩期的 Aegis 開放時間差一個 Step，分開 review 與合併 |
| D1 | **兩期的時程** | A 現在開發，用 mockserver 測完就開 PR；Aegis Dev 聯測等 Step 2、3 交付測試憑證。B 在入金申報完成後開發，Step 4 上 Dev 後聯測 | A 的 API 已在 Dev；B 的提領 gas 依賴入金申報（契約已在 SPEC v0.10，第 0 節） |
| D2 | **誰能登記** | 機構投資人，且 `vaultOnboardingStatus = COMPLETED`（有已完成的託管錢包）、投資人資格有效。用 `CompanyGuard` 擋發行方 | 一個投資人只有一個託管錢包（`VaultWallets` 的 `CUSTODY`）；發行方不允許提領到自己的地址是產品決定，API 本身不擋（第 0 節） |
| D3 | **地址屬於本人怎麼確認**（已確認，上線前待合規確認） | 投資人在登記時勾選聲明「此地址由本公司控制」並填用途說明；admin（`MANAGE_INVESTOR_KYC`）審核通過後才送 ⑤。不做簽章證明 | ⑤ 只收 `referenceId`、`name`、`network`、`address`，帶 `owner` 或證明文件回 400（v0.12 §7.2），確認只能在 DQ 這邊做；機構常用多簽或合約錢包，簽訊息不一定可行。合規要收證明文件時，再加上傳 |
| D4 | **地址規則** | `0x` 加 40 個十六進位字元；比對一律轉小寫，存原樣。網路固定用 `AEGIS_VAULT_NETWORK`。拒絕：同一投資人重複登記（不含已拒、已撤回）、其他投資人已登記、任何 `VaultWallets.address`（DQ 建的託管或發行方錢包）。每位投資人最多 5 個進行中或可用的地址 | mock 對託管錢包地址與同客戶重複回 `422 WHITELISTED_WALLET_INVALID`，DQ 先擋，不用佔一個 referenceId；同一地址給兩位投資人會讓登記冊分不清持有人 |
| D5 | **⑤⑥ 怎麼送** | 一個 `BusinessIntent`（`type = EXTERNAL_ADDRESS`），照 M3 開戶的做法：先只有 ⑤（`sealed = false`）；⑤ `COMPLETED` 拿到 `whitelistedWalletId` 後，在同一個交易 `appendRequests` ⑥ 並 seal。referenceId：`dq-xa-<id>-register`、`dq-xa-<id>-whitelist`（被駁回或失敗的地址重新登記時是新的一筆，`<id>` 不會重複，所以不帶 attempt）。結果由 `syncIntent` 從資料庫重算，webhook 與輪詢的先後不影響 | 沿用 M1 的佇列、重送、例外佇列；⑥ 的 `queueKey` 已是託管錢包，`409 WALLET_LOCKED_BY_PENDING_UPDATE` 是 retryable，M1 會用同一個 referenceId 重送 |
| D6 | **狀態** | `PENDING_REVIEW` →（admin 退回）`REJECTED`／（投資人撤回）`WITHDRAWN`／（核准）`REGISTERING`（⑤）→ `WHITELISTING`（⑥）→ `ACTIVE`；⑤ 或 ⑥ 被 Aegis 拒絕、`KYT_FAILED`、例外被關閉 → `FAILED`（存原因給投資人看）；admin 停用 → `DISABLED` | 投資人要看到進度與被拒原因；`FAILED` 的地址要重新登記（新的一筆） |
| D7 | **停用** | admin 可以把 `ACTIVE` 的地址改成 `DISABLED`（必填原因）：之後不能用它申請提領；已在進行的提領不受影響。Aegis 端的外部地址與提領白名單不變，要移除時請 Aegis 在後台處理 | 指南沒有刪除外部地址或移出提領白名單的 API |
| D8 | **環境開關**（已確認） | **不加**環境變數。程式上線後 dev、stg、正式環境都開放；`KYT_NOT_AVAILABLE_FOR_NETWORK` 依 D9 處理 | 指南 v0.12 §13：正式環境的 Open API 要在 Conflux KYT 接上後才提供，不會有「有連線但沒有 KYT」的期間；少一個環境變數，部署也不用另外設定 |
| D9 | **錯誤碼處理** | `KYT_FAILED`、`KYT_NOT_AVAILABLE_FOR_NETWORK`、`WHITELISTED_WALLET_INVALID` → 地址 `FAILED`，不進例外佇列（這些是地址本身或環境的問題，重送沒用），`failureCode`、`failureReason` 給投資人與 admin 看（`KYT_NOT_AVAILABLE_FOR_NETWORK` 顯示「此環境尚未開放外部地址」）；`502 KYT_UNAVAILABLE` → 至少隔 5 分鐘用同一個 referenceId 重送；⑥ 的 `422 WALLET_UNCHANGED` → 當成完成（地址已在白名單）；其他照 M1 | v0.12 §7.2、§11。M1 現在的退避從 5 秒開始，`KYT_UNAVAILABLE` 前幾次重送一定還是 502 |
| D10 | **提領怎麼做（B）**（已確認：admin 核准） | 新增 `LifecycleChangeKind.WITHDRAWAL`，沿用 M10 轉讓：投資人申請（bond、數量、`ACTIVE` 的外部地址、原因）→ admin（`MANAGE_LIFECYCLE`）核准 → 外部地址還不在該檔代幣的 allowlist 時，用發行方 client 送 ⑪ `SET_ALLOWLIST`（`{ whitelistedWalletId }`）→ ⑪ `COMPLETED` 後用投資人 client 送提領（`queueKey` 是代幣）。可提數量用 M10 的 `transferProblems`（扣掉凍結、進行中的轉讓與提領；剩下的持倉要是 0 或不低於最低持有量、數量符合遞增單位） | 指南 §7.3：提領要等 ⑪ `COMPLETED`，太早送回 422 並佔用 referenceId。提領和轉讓同一個錢包同時進行時，§7.6 的「先提領會鎖住數量」會讓後送的那筆失敗，所以同一個託管錢包一次只核准一筆轉出（轉讓或提領） |
| D11 | **外部地址上的部位（B）**（已確認） | `RegisterEntries` 加 `walletKind`（`CUSTODY` 預設、`EXTERNAL`），`walletId` 放 `whitelistedWalletId`；新分錄類型 `WITHDRAWAL`（託管 −、外部 +，同一筆提領的兩列）。對帳：`INVESTOR_EXTERNAL` 的持有人用 `ExternalAddresses` 對到投資人，跟登記冊比對。付息：照登記冊持倉，外部地址的部位算給同一位投資人。贖回：`BATCH_BURN` 的對象依 `walletKind` 送 `{ walletId }` 或 `{ whitelistedWalletId }`（§7.5）。投資人資格失效關 allowlist 時，外部地址一起關 | 現在對帳會讀到外部持有人，但登記冊沒有對應的分錄，會被當成不一致；贖回現在只送 `{ walletId }` |
| D12 | **提領的 gas（B）** | 提領的 gas 由投資人託管錢包的 CFX 付（§7.1、§7.6），**由 Aegis 補**；DQ 收到 `DEPOSIT_DETECTED` 後自動申報（[入金申報](digiquick-bond-cmtat-deposit-declaration-dev-plan.md) D2），入帳後才能用。admin 核准視窗顯示託管錢包的 CFX `confirmedAmount`，`INSUFFICIENT_GAS_FEE` 進例外佇列 | 沒有入金申報，正式流程的提領一定 `INSUFFICIENT_GAS_FEE` |
| D13 | **通知** | 新 `NotificationKind`：`EXTERNAL_ADDRESS_SUBMITTED`（admin）、`EXTERNAL_ADDRESS_ACTIVE`、`EXTERNAL_ADDRESS_REJECTED`（含 admin 退回與 `FAILED`，附原因）、`EXTERNAL_ADDRESS_DISABLED`（投資人）；B：`WITHDRAWAL_REQUESTED`（admin）、`WITHDRAWAL_REJECTED`、`WITHDRAWAL_FAILED`（投資人）、`WITHDRAWAL_COMPLETED`（投資人、發行方） | 照 M11 D1 的 outbox；`dedupeKey` `<事件>:<id>:<收件對象>` |
| D14 | **admin 權限** | 外部地址：查看 `VIEW_INVESTORS`，審核與停用 `MANAGE_INVESTOR_KYC`；提領：查看 `VIEW_ASSETS`，核准與退回 `MANAGE_LIFECYCLE`；重送、關閉例外照舊 `SUBMIT_VAULT_REQUESTS`。不新增 `AdminAction` | 外部地址屬於投資人盡職調查，提領屬於 bond 存續，都有現成的權限項；不用改 enum 與補權限 |

## 3. 設計

### 3.1 資料

A：migration `1789000014000-AddExternalAddresses`

| 表 | 重點欄位 |
| --- | --- |
| `ExternalAddresses` | `investorId`、`vaultClientId`、`custodyWalletId`（`VaultWallets.id`）、`network`、`address`、`addressLower`（索引）、`name`、`purpose`（投資人填的用途）、`declaredAt`、`declaredBy`（客戶帳號）、`status`（D6）、`whitelistedWalletId`（⑤ 完成後；一般索引，不設唯一：⑥ 失敗後重新登記可能拿到同一個 id）、`businessIntentId`（唯一）、`reviewedBy`、`reviewedAt`、`reviewNote`、`failureCode`、`failureReason`、`disabledBy`、`disabledAt`、`disabledReason`、`activatedAt`、`createdAt`、`updatedAt` |

- 部分唯一索引：同一 `addressLower` + `network` 在 `REJECTED`、`WITHDRAWN`、`FAILED` 以外只能有一筆（D4）。
- `down()` 刪表；`NotificationKind` 是字串欄位，不用改 enum。

B：另建提領 migration，編號於開發時確認。`1789000015000` 已用於入金申報（`AddVaultDeposits`）。

- `LifecycleChanges` 加 `toWhitelistedWalletId`、`externalAddressId`、`withdrawalIntentId`；`kind` 加 `WITHDRAWAL`、`step` 加 `WITHDRAWAL`。
- `RegisterEntries` 加 `walletKind`（預設 `CUSTODY`，既有資料不用回填）、`kind` 加 `WITHDRAWAL`。
- `ReconciliationLines` 加 `walletKind`。

### 3.2 程式（digiquick-api）

- 新模組 `core/external-address/`（models、repositories、services、resolvers），照 `core/vault-onboarding/` 的結構：
  - `models/external-address.ts`（純函式）：地址檢查、狀態推導（從 ⑤⑥ 請求重算）、referenceId。單元測試。
  - `ExternalAddressService`：`submit`、`withdraw`（投資人撤回）、`review`（核准／退回）、`disable`、`syncIntent`；監聽 M1 的 `vault.request-changed`、`vault.intent-changed`。
  - 安全網 cron：併進 listener 現有的開戶安全網 cron（`VaultOnboardingSyncCron`），重新套用進行中的外部地址意圖。
  - main 與 listener 都要載入模組（同 M3）。
- `core/vault/models/vault-policy.ts`：`KYT_UNAVAILABLE` 的重送間隔最少 5 分鐘；`classifySubmission` 不改其他行為。`WALLET_UNCHANGED` 的「當成完成」放在 `ExternalAddressService`（只對 ⑥），不改 M1 的共用邏輯。
- B：`core/lifecycle/` 加提領（`requestWithdrawal`、核准時 ⑪ → 提領、`applyCompleted` 寫 `WITHDRAWAL` 分錄）；`core/register/` 的 `holdings` 以 `(walletKind, walletId)` 為鍵、對帳比對外部持有人；`redemption-service.ts` 的 `BATCH_BURN` 依 `walletKind` 組對象。

### 3.3 GraphQL

| | 誰 | 說明 |
| --- | --- | --- |
| `myExternalAddresses` | 投資人 | 自己公司的地址、狀態、被拒原因 |
| `submitExternalAddress(name, address, purpose, declared)` | 投資人 | D2–D4；`declared` 必須是 `true` |
| `withdrawExternalAddress(id)` | 投資人 | 只在 `PENDING_REVIEW` |
| `externalAddresses(status, investorId)` | admin `VIEW_INVESTORS` | 待審與全部；附 ⑤⑥ 的請求（`VaultRequestView`，含 `review.aegisStage`） |
| `reviewExternalAddress(id, action, note)` | admin `MANAGE_INVESTOR_KYC` | 退回必填原因 |
| `disableExternalAddress(id, reason)` | admin `MANAGE_INVESTOR_KYC` | D7 |
| B：`requestWithdrawal(assetId, externalAddressId, units, reason)` | 投資人 | D10 |
| B：`cancelBondWithdrawal(id)` | 投資人 | 撤回還在 `PENDING_APPROVAL` 的提領（同 `withdrawBondTransfer`；不用 withdraw 命名，避免和「提領」混淆） |
| B：既有 `approveLifecycleChange`、`rejectLifecycleChange` | admin `MANAGE_LIFECYCLE` | 支援 `WITHDRAWAL` |

`api.graphql` 只加這次的型別（同 M1–M11 的做法）。

### 3.4 前端

- **digiquick-app**：投資人選單加「External Addresses」頁（`pages/investor/external-addresses.tsx`）：列表（名稱、地址、狀態、原因）、新增視窗（名稱、地址、用途、聲明勾選；提示「Aegis 審核需要時間」）、撤回。B：`pages/investor/holdings.tsx` 每檔 bond 加「Withdraw」，沿用 `components/Lifecycle/TransferBtn.tsx` 的樣式；`MyLifecycleRecords` 顯示提領紀錄。
- **digiquick-admin**：Pending KYC 頁加「External Addresses」分頁：待審列表、審核視窗（投資人、地址、用途、聲明時間，以及這個地址在其他投資人或錢包是否出現過）；已核准的顯示 ⑤⑥ 進度與例外操作（沿用 `components/VaultRequests/`）、停用按鈕。B：`pages/bondLifecycle` 加提領（核准視窗顯示可提數量、⑪ 是否需要、託管錢包 CFX 餘額）；`pages/bondRegister` 的持有人顯示錢包類型。
- 兩個前端都要 `yarn codegen`，不手改 `utils/hooks/types.ts`。

### 3.5 mockserver

⑤⑥ 與提領已經實作（`src/routes/wallets.js`、`src/routes/withdrawals.js`），KYT 可以用地址結尾模擬（`dead` → `KYT_FAILED`、`beef` → `KYT_UNAVAILABLE`），也可以用 `MOCK_KYT_UNAVAILABLE_NETWORKS` 模擬正式環境。要依 v0.12 補的：

- `KYT_UNAVAILABLE` 的結果保留 5 分鐘（太早重送仍回 502），用來測 D9。
- `name` 的長度上限依 v0.12（錢包 1–200 字元；⑤ 的上限拿到 SPEC 後確認，目前 mock 是 100）。
- 開一個 `feature/guide-v0.12` 分支，跟 A 一起開 PR。

## 4. 開發流程

照 [DigiQuick 開發流程](digiquick-development-workflow.md) 第 6 節：

1. **開始前**：`git fetch origin`，從 `origin/v2/develop` 開 D0 的分支；mockserver 從 `origin/main` 開。
2. **api（A）**：
   1. migration、entity（註冊到 `database/all-entities.ts`）。
   2. `models/external-address.ts` 與單元測試。
   3. `ExternalAddressService`、事件處理、cron。
   4. `vault-policy.ts` 的 `KYT_UNAVAILABLE`。
   5. resolver、權限、通知模板。
   6. 整合測試（Postgres + mockserver），見第 5 節。
   7. `api.graphql`。
3. **mockserver**：第 3.5 節。
4. **admin、app**：`yarn codegen` 後做第 3.4 節的頁面。
5. **每個 repo commit 前**：`yarn lint`，api 跑 `yarn build main`、`yarn build listener`，前端跑 `yarn build`；pre-commit 不可跳過。
6. **commit／push／開 PR 只在使用者要求時做**：base `v2/develop`，說明互相連結；列出 migration `1789000014000-AddExternalAddresses`；沒有新的環境變數（D8）。
7. **不做**：合併 PR、推到 `develop`／`main`、打 tag、上正式環境。
8. 開發紀錄寫成 `digiquick-bond-cmtat-external-address-dev-notes.md`。
9. B 照同樣步驟，等 D1 的條件成立再開始。

## 5. 測試計畫

| 層 | 內容 |
| --- | --- |
| 單元 | 地址格式與正規化；重複、他人地址、DQ 錢包地址；狀態推導（⑤⑥ 各種結果、重送後的請求）；referenceId；`KYT_UNAVAILABLE` 的重送間隔 |
| 整合（Postgres + mockserver） | 登記 → 審核 → ⑤ → ⑥ → `ACTIVE`（經 webhook，也經輪詢）；admin 退回、投資人撤回；⑤ 被 Aegis 拒（`mock-reject`）→ `FAILED`；`KYT_FAILED`（地址結尾 `dead`）→ `FAILED` 不進例外佇列；`KYT_UNAVAILABLE`（結尾 `beef`）→ 5 分鐘後同 referenceId 重送；`KYT_NOT_AVAILABLE_FOR_NETWORK`（`MOCK_KYT_UNAVAILABLE_NETWORKS`）→ `FAILED`；⑥ `409 WALLET_LOCKED_BY_PENDING_UPDATE` → 重送後完成；⑥ `WALLET_UNCHANGED` → 完成；`KYT_NOT_AVAILABLE_FOR_NETWORK` 的原因在 APP 與 admin 顯示；權限；通知只寫一次 |
| 整合（B） | 提領：⑪ 後提領、已在 allowlist 時直接提領；數量檢查（凍結、進行中的轉讓）；完成後登記冊兩列分錄；對帳與 mock 的 `INVESTOR_EXTERNAL` 一致；外部地址部位的付息與 `BATCH_BURN`；`INSUFFICIENT_GAS_FEE` → 例外佇列 |
| 回歸 | 完整 `yarn test`（含 M1–M11）、三個 repo 的 build |
| 畫面 | headless Chrome：APP 登記與進度、admin 審核與停用；B 加提領 |
| Aegis Dev 聯測（A，Step 2、3 交付後） | `/v1/me` 的 scope 含 `WALLET_WRITE`、`kytRequiredNetworks` 為 `[]`；`CONFLUX_TESTNET` 的地址 ⑤⑥ 完成；`GET /v1/clients/{id}/whitelisted-wallets` 與錢包的 `whitelistedWalletIds` 跟 DQ 一致；Aegis 拒絕一筆，DQ 顯示原因 |
| Aegis Dev 聯測（B，Step 4 後） | scope 含 `WITHDRAWAL_WRITE`；Aegis 補託管錢包測試 CFX；⑪ 與提領完成；holders 的 `INVESTOR_EXTERNAL` 與登記冊一致；外部地址贖回（v0.12 Step 5 驗收範例） |

## 6. 要問 Aegis 的事

1. 外部地址能不能刪除或停用？能不能從託管錢包的提領白名單移除？（指南沒有這些 API；D7 暫時只在 DQ 端停用）
2. ~~正式環境投資人託管錢包的提領 gas 由誰補？~~ 已決定由 Aegis 補；申報入金的契約在 SPEC v0.10 §3.5.11（第 0 節）。要另外問：Aegis 怎麼知道哪個投資人託管錢包要補幣、補多少（例如 DQ 在核准提領時通知，或 Aegis 監控餘額）？
3. ~~SPEC 請提供一份~~ 已提供 v0.10。仍要確認：⑤ 的 `name` 長度上限（SPEC §3.5.5 沒寫）、同一客戶重複登記同一地址時的回應（mock 是 `422 WHITELISTED_WALLET_INVALID`）。
4. 已登記的外部地址，之後換成其他投資人登記同一地址時，Aegis 會不會擋？（D4 先在 DQ 擋）
5. Conflux 主網 KYT 預計何時接上？（決定正式環境何時能用外部地址與提領；D8 不加開關）
6. 外部地址上的代幣被凍結或強制轉移時，webhook 的內容和託管錢包一樣嗎？（D11 的對帳與 M11 凍結通知）

## 7. 風險與注意

- **測試時間**：Aegis Dev 的測試憑證跟 Step 2、3 一起交付，日期未定；交付前只能用 mockserver。先把後端固定對外 IP 與 webhook URL 交給 Aegis（v0.12 §2），否則交付後也連不上。
- **審核時間**：⑤、⑥、⑪、提領每一筆都要 Aegis 人工審核，一次提領最多 4 筆審核，正式環境可能要好幾天；APP 要讓投資人看得到目前卡在哪一步。
- **地址持有權**：DQ 只靠聲明與 admin 審核（D3），送錯地址的代幣拿不回來。APP 的新增視窗要再確認一次地址。
- **外部地址的部位**：DQ 和 Aegis 都管不到投資人自己的私鑰；代幣在外部地址被轉走時，對帳會顯示不一致，要由 admin 用 M9 的對齊處理。CMTAT allowlist 限制只有 allowlist 上的地址能收代幣，可以降低這種情況。
- **Step 3 前的限制不影響**：v0.12 §5.2 說 Step 3 前 ⑤⑥ 的 `GET /v1/requests` 停在 `PENDING_AEGIS_REVIEW`，但測試憑證在 Step 3 交付時才給，所以不需要為這段期間另寫「查結果本身」的邏輯。
- **版本差異**：v0.10 的 custodian 錢包由 Aegis 建立並持有；v0.11、v0.12 改成由發行方建 custodian 測試錢包，DQ 的程式照 v0.11 實作。⑪ 由發行方 client 送出、Aegis 審核後由 custodian 錢包簽署，兩種模式下 DQ 送出的請求相同。
