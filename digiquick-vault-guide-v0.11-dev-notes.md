# DigiQuick 冷錢包串接：依串接指南 v0.11 修改的開發紀錄

- 日期：2026-12-04
- 依據：[串接指南 v0.11](digiquick-integration-guide-v0.11.md)（Dev 聯測草稿），與 [v0.7](digiquick-integration-guide-v0.7.md) 比對
- 流程：[DigiQuick 開發流程](digiquick-development-workflow.md)
- Repo 與分支：
  - `mockserver`：`feature/guide-v0.11`，從 `origin/main`（`a10f22a`）開；commit `1c6e037 依串接指南 v0.11 更新 mock`，審核修正 `885f261`（第 7 節）、`5d9ef6c`（第 8 節）
  - `digiquick-api`：`v2/feature/vault-guide-v0.11`，從 `origin/v2/develop`（`62c2266`，已含 M11）開；commit `d43a8d9 冷錢包串接改依指南 v0.11：ALLOWLIST 給 custodian、簽最終的 request target`，審核修正 `ddeab4e`（第 6 節）、`c070e0b`（第 8 節）
  - `dacc_chainfusion_docs`：e2e 腳本的 README 改以 v0.11 為準（PR #5 的 `aac8892`）
- PR：[mockserver#1](https://github.com/huangsq1975/mockserver/pull/1)（base `main`）、[digiquick-api#65](https://github.com/DigitalAssetClearingServiceLimited/digiquick-api/pull/65)（base `v2/develop`）、[dacc_chainfusion_docs#5](https://github.com/huangsq1975/dacc_chainfusion_docs/pull/5)，說明互相連結
- 狀態：已開 PR。第一次審核的問題都已處理：digiquick-api#65 6 項（5 項修正、1 項不改，第 6 節）、mockserver#1 7 項（全部修正，第 7 節）；本文件（#6）6 項（5 項修正、1 項不成立，第 8 節），等待再審。lint、build、完整測試通過；e2e 完整流程（開戶到贖回）在 mockserver、digiquick-api 的 v0.11 分支上 12/12 通過
- **合併順序**：先 mockserver#1。digiquick-api#65 的 mockserver 整合測試需要 v0.11 的 mock（舊 mock 的 `ALLOWLIST` 在 maker，新設定會被拒）

## 0. v0.11 對 DigiQuick 的影響

| v0.11 的改動 | 章節 | DigiQuick 要不要改 |
| --- | --- | --- |
| `ALLOWLIST` 從 maker 移到 custodian；白名單變成 Aegis 審核、custodian 簽署的申請 | §7.3 ⑨ ⑪ | **要**：授權的錢包（第 1 節）。白名單請求本身的格式不變 |
| 既有代幣維持原本的角色分工 | §1.2 | **要**：每個設定記住自己的分工，否則舊代幣的鏈上檢查會判成角色不符 |
| 六筆角色授權都帶 `walletId` | §7.3 ⑨ | 不用，原本就帶 |
| 代幣 `roles[]` 帶 `walletKind` | §9 | 不用，DigiQuick 依 `role` 與 `walletId` 比對 |
| Dev 的 `cmtatCustodianWallets` 是 `[]`，custodian 是發行方自己建的測試錢包 | §7.1 | 不用，開戶時原本就建 admin、maker、custodian |
| `422 INSUFFICIENT_GAS_FEE` 佔用 referenceId，補足後換新的重送 | §7.1、§11 | 不用改程式，例外佇列原本就是這樣處理（加了測試） |
| 簽「最終 URL 序列化後」的 `pathname + search` | §3.3 | **要**：見第 1 節「簽章」 |
| 代理改寫 request target：query 的 `;`、`//`、`.`／`..` | §3.6 | **要**：同上 |
| 驗簽前檢查請求內容；body 上限 1 MB、條款上傳 15 MB（超過回 JSON `413 PAYLOAD_TOO_LARGE`） | §3.7 | 不用：DigiQuick 一律送 `application/json` 的 UTF-8。條款 PDF 上傳前就檢查不超過 10,000,000 bytes（`cmtatTermsFileErrors`），base64 後約 13.4 MB，在 15 MB 以內；其他請求都遠小於 1 MB |
| 入口的純文字 413、429 | §3.8 | **要**：錯誤碼的記法（第 1 節） |
| `Cache-Control: no-store`、`/healthz` 格式 | §3.9、§12 | 不用，DigiQuick 不呼叫 `/healthz` |
| §5.1 的 `delayed`、區塊欄位，§10.5 告警 webhook，持有人快照 | | 不做，Aegis 還在規劃 |

## 1. digiquick-api

### 角色分工（`core/cmtat/models/cmtat-setup.ts`）

- `CmtatRoleLayout`：`V0_7`（maker：`MINTER`、`BURNER`、`ALLOWLIST`；custodian：`PAUSER`、`ENFORCER`、`ERC20ENFORCER`）、`V0_11`（maker：`MINTER`、`BURNER`；custodian：`ALLOWLIST`、`PAUSER`、`ENFORCER`、`ERC20ENFORCER`）。
- `CmtatRoleLayout` 與 `CURRENT_ROLE_LAYOUT = V0_11` 定義在 entity（`database/entities/cmtat-token.ts`），由 `cmtat-setup.ts` 重新匯出；entity 不能引用 `@@` alias（`yarn migration:run` 不載入 tsconfig-paths）。
- `ROLE_GRANTS_BY_LAYOUT`、`roleGrants(layout)`（不認得的值丟錯，不猜）。原本的 `ROLE_GRANTS` 拿掉。
- `expectedRoles(layout, wallets)`：多一個參數。`CmtatSetupService` 的四個呼叫（授權、驗證、重新開始讀鏈上、重新開始補授權）都用該設定的 `roleLayout`；`start` 建立時寫 `CURRENT_ROLE_LAYOUT`。
- 白名單（M7 `BATCH_SET_ALLOWLIST`、M8 取消、M10 轉讓的 `SET_ALLOWLIST`）的請求格式不變，簽署的錢包由 Aegis 依角色決定，DigiQuick 不用改。

### 資料（migration `1789000013000-AddCmtatRoleLayout`）

- `CmtatTokens.roleLayout varchar NOT NULL DEFAULT 'V0_11'`（entity 的預設值用 `CURRENT_ROLE_LAYOUT`；migration 寫死當時的值），CHECK `CHK_CmtatTokens_roleLayout`（`V0_7`、`V0_11`）。
- 回填：已有 `cmtatTokenId` 的（已部署）是 `V0_7`；其他是還沒部署的，維持 `V0_11`，部署時就用新分工。
- **假設**：已部署的代幣都是照 v0.7 授權的。如果 Dev 上有已部署、但後來在 Aegis 端改成新分工的代幣，要手動把該列改成 `V0_11`，否則鏈上檢查會失敗（`ROLES_NOT_GRANTED`）。
- `down()`：刪除欄位。**已有以 `V0_11` 部署的代幣時拒絕撤銷**：重跑 `up()` 會把它們標成 `V0_7`，之後的角色檢查與授權就照錯的分工。真的要撤銷，先確認那些代幣的分工，手動處理後再撤。
- `roleLayout` 沒有放進 GraphQL，前端不用 codegen。

### 簽章（`core/vault/services/vault-signer.ts` 的 `requestTarget`）

- 原本 `VaultApiClient.send` 簽傳進來的字串，再交給 axios 送出。呼叫端都用 `URLSearchParams`／`encodeURIComponent` 組，所以目前不會出錯，但沒有保護：
  - query 有字面的 `;` 時，代理改成 `&` 再驗簽 → 401。
  - axios 0.26 用舊的 `url.parse`，會再跳脫 `|`、`^`、`` ` ``、`{`、`}`、`'` 等字元 → 送出的與簽的不同 → 401。
- 現在 `send` 先用 `requestTarget(path)` 算出 Aegis 實際收到的字串，**簽這個字串、也送這個字串**：
  - `new URL(path, …)` 取 `pathname + search`（編碼中文與空格）
  - query 的字面 `;` → `%3B`
  - 跳脫 `url.parse` 會跳脫的字元
- 代理或 URL 解析會改寫的路徑**不整理，直接拒絕**（`VaultInvalidPathError`）：不是 `/v1/` 開頭、含 `#`、path 有字面的 `\`（URL 解析把它當成 `/`，`/v1/clients/a\..\../cmtat/x` 會變成 `/v1/cmtat/x`；`%5C` 照常通過）、有空片段（`//`、結尾的 `/`）、有 `.` 或 `..` 片段（含 `%2e` 的寫法）。這些只會來自空的或沒編碼的 id，整理後會送到別的端點（例如空的 issuer id 讓 `/v1/clients//cmtat/…` 變成 `/v1/clients/cmtat/…`）。檢查在整理之前、對每個片段做，所以 `/v1/../healthz` 也擋得到。片段內的點（`dq.a..b`）和 query 裡的 `..` 不受影響。
- 比指南嚴格的地方（刻意）：指南 §3.6 只說 `%2e` 會原樣通過代理，沒說不能用；結尾的 `/` 指南也沒禁止。DigiQuick 的 id 不會產生這兩種寫法，出現就是程式錯誤，所以一律拒絕。目前沒有端點以 `/` 結尾，之後有的話再放寬。
- 送單（`submitOne`）遇到 `VaultInvalidPathError` 不送出，直接 `SUBMISSION_REJECTED`、`lastError.code = INVALID_REQUEST_PATH`（`httpStatus` null、不佔用 referenceId）進例外佇列；不會當成連線錯誤一直重試。查詢（驗證角色、持有人等）遇到時照一般錯誤往上丟。
- 已編碼的字串算出來不變，所以既有的 referenceId 查詢、分頁 cursor 都不受影響。

### 錯誤（`core/vault/services/vault-api-client.ts`）

- body 不是 JSON 時，HTTP status ≥ 400 記成 `HTTP_<status>`（原本是 `INVALID_JSON_RESPONSE`），message 是 body 前 200 字。2xx 卻不是 JSON 時仍是 `INVALID_JSON_RESPONSE`。
- 結果：入口的純文字 429 照 `Retry-After: 1` 在 client 內重試（原本就是依 status）；入口的 413 是一般的 4xx 拒絕，不佔用 referenceId，可以從例外佇列用同一個 referenceId 重送（但 body 不會變小，實際上要從業務端處理）。

### 錢包用途文字（`core/vault-onboarding/models/onboarding-plan.ts`）

- maker：`CMTAT mint and burn`；custodian：`CMTAT allowlist, pause and freeze, approved by Aegis`。
- 只影響之後新建的錢包；已建的錢包在 Aegis 的說明不會變。

### gas 不足

- 不用改程式：422 → `SUBMISSION_REJECTED`、例外佇列開啟；同一個 referenceId 重送被擋（`canResendSameReference`），換新 referenceId 重送（`-r1`）可以。
- 後台例外佇列顯示的是錯誤碼 `INSUFFICIENT_GAS_FEE` 與 Aegis 的訊息，**沒有**另外顯示「請 Aegis 補測試 CFX」的提示；要顯示得改 GraphQL 與 admin，這次沒做（第 4 節）。

## 2. mockserver

| 項目 | 做法 |
| --- | --- |
| 角色分工 | `ROLE_LAYOUTS['v0.11' \| 'v0.7']`；部署時把 `config.roleLayout`（`MOCK_ROLE_LAYOUT`，預設 `v0.11`）記在代幣上，角色檢查依代幣的分工。白名單由持有 `ALLOWLIST` 的錢包簽署，沒有人持有 → `CMTAT_ROLE_NOT_ASSIGNED` |
| 查詢 | 代幣 `roles[]` 帶 `walletKind`（已指派 `ISSUER_WALLET`，未指派 null）；發行方 client 帶 `cmtatCustodianWallets: []` |
| gas | `POST /mock/wallets/:walletId/gas {sufficient}`，或 referenceId 帶 `mock-no-gas` → 建單時 422 `INSUFFICIENT_GAS_FEE`。簽名錢包：部署、角色、`SET_*` 是 admin；白名單是 custodian；發行、銷毀是 maker；提領是投資人託管錢包 |
| §3.6 代理 | 新檔 `src/ingress.js`：`forwardedTarget` 改寫（`//`、`.`、`..`、query 的 `;`）後才路由與驗簽，路由用改寫後的 path 本身（`forwardedPath`），不經 URL 解析，所以 `%2e` 跟 Dev 一樣原樣轉送、不當成點；`#` → 純文字 400；改寫後的 path 前綴不是 `/v1/`、`/healthz` → 純文字 404（`/v1/../mock/state` 也是）；`/v1/` 底下大小寫不符或沒有對應路由（例如 `/v1/%2e%2e/mock/state`）→ JSON 404。`/mock/*` 不經過入口，但只限原始與改寫後的 path 都在 `/mock/` 底下（`/mock/../v1/…` 要驗簽） |
| §3.7 請求內容 | 找到路由後、驗簽前檢查（沒有對應路由時先回 404），400 帶 `details.reason`；JSON 語法錯誤、最上層不是物件或陣列 → 400 沒有 `details`；BOM 略過但簽章涵蓋 |
| §3.7、§3.8 body 上限 | 服務端：超過 1 MB（條款上傳 15 MB）→ JSON `413 PAYLOAD_TOO_LARGE`（有 `X-Request-Id`）。入口：16 MB 以上 → 純文字 413，讀完 body 才回（先回的話，還在送 body 的 client 會收到 EPIPE）；`/mock/*` 一律 JSON 413 |
| §3.8 入口限流 | `MOCK_INGRESS_RATE_LIMIT_PER_SEC` > 0 時依來源位址的純文字 429（`Retry-After: 1`、沒有 `X-Request-Id`）。計數放在 state，`/mock/reset` 清空 |
| §3.9、§12 | 服務的每個回應帶 `Cache-Control: no-store`、`X-Request-Id`；`/healthz` 回 `{ success, data: { status: "ok" } }`，`MOCK_READY=false` → 503 |
| 範例與文件 | `examples/vault-client.js` 改成 §3.3 的寫法（先接 base URL 與 path 再解析，保留 base URL 的 path 前綴；簽章從 `/v1` 開始）；`examples/full-flow.js` 把 `ALLOWLIST` 給 custodian；README、`package.json` 版本改成 v0.11 |

- `/v1/me` 的欄位原本就跟 §9 一致，沒改。mock 的 `kytRequiredNetworks` 預設是全部網路，Dev 是 `[]`；要一樣時設 `MOCK_KYT_REQUIRED_NETWORKS=`（e2e 腳本有設）。
- 新的設定都可以用 `PATCH /mock/config` 在執行中改（`roleLayout`、`ingressRateLimitPerSec`、`ready`），型別不對時回 400。

## 3. 測試

| 項目 | 結果 |
| --- | --- |
| mockserver `npm test`（Node 18） | 15 通過，新增 8 個：v0.11 角色與舊分工代幣、gas、§3.6、§3.7、§3.8／§3.9／§12，以及審核修正的 3 個（第 7 節） |
| api `yarn lint`、`yarn build main`、`yarn build listener` | 通過 |
| api 單元測試 | 286 通過；新增 `requestTarget` 6 個（含拒絕 `//`、`.`、`..`、`%2e`、`/v1/../healthz`）、入口 413／429 2 個、兩種分工 2 個 |
| CMTAT 整合測試（Node 18，mockserver `feature/guide-v0.11`） | 31 通過。新增：新設定 `ALLOWLIST` 給 custodian、mock 上也是；`V0_7` 的設定授權與檢查都照舊分工；admin 錢包 gas 不足 → 例外佇列、同 referenceId 被擋、補足後 `-r1` 部署成功；migration 回填、CHECK，以及有 `V0_11` 已部署代幣時 `down()` 拒絕 |
| vault 整合測試 | 22 通過。新增：中文與空格、`;`、axios 會跳脫的字元，簽章都通過（200）；空的 issuer id（`//`）不送出、直接 `SUBMISSION_REJECTED`（`INVALID_REQUEST_PATH`）進例外佇列，mock 沒收到；照舊做法送字面 `;` → 401；入口 429 等過 `Retry-After` 後成功；入口 413 記成 `HTTP_413`、不佔用 referenceId |
| 開戶整合測試 | 15 通過 |
| 其他整合測試（Node 16） | notification 11、lifecycle 11、offering 12、allocation 10、settlement 23、bond 14、company 43 全部通過 |
| e2e 完整流程（`e2e/vault-full-flow/run.sh`） | 12/12 通過，第 5 步 `ALLOWLIST→CUSTODIAN`，20 筆請求全部 `COMPLETED`，對帳 `MATCHED` |

- settlement 有一個 M9 migration 測試會逐一撤銷最新的 migration，多了 `AddCmtatRoleLayout` 後改成撤銷四次（同 M11 時的做法）。offering 也有一個撤銷到 M6 再重跑的測試。兩者的 fixture 有以預設 `V0_11` 部署的代幣，會被 `down()` 的保護擋下，所以測試先把它們標成 `V0_7`。

## 4. 部署

- **沒有新的環境變數。**
- migration `AddCmtatRoleLayout` 啟動時自動執行，只加一個欄位並回填，資料量小。
- 部署後新確認的債券用 v0.11 分工；**已經在 `GRANTING_ROLES` 的設定**會被標成 `V0_7`（已有 `cmtatTokenId`），照舊授權給 maker。如果那時 Aegis 已經改成 v0.11 的規則，`ALLOWLIST` 授給 maker 會被拒（`CMTAT_VALIDATION_FAILED`），要手動把該列改成 `V0_11`，再從例外佇列換新 referenceId 重送或重新開始。部署前先確認沒有進行中的合約設定最單純。
- Dev 聯測前要做的（不用改程式）：`AEGIS_VAULT_NETWORK=CONFLUX_TESTNET`、base URL 設成 Dev 的 Open API；後端對外 IP 交給 Aegis 加白名單；首次送單前把 admin、maker、custodian（與要提領的投資人託管地址）交給 Aegis 補測試 CFX。

## 5. 待辦與注意

- **SPEC 版本**：v0.11 對應 SPEC v0.9，但本 repo 的 `SPEC.md` 還是 v0.7。mockserver 在 v0.11 沒提到的細節照 SPEC v0.7；有出入時以指南為準。要請 Aegis 提供 SPEC v0.9。
- **白名單要等 Aegis 審核**：同一檔代幣的異動一筆一筆排隊（`tokenQueueKey`），白名單在審核時，後面的發行、轉讓、贖回都要等。邏輯不用改，但後台和客戶前台目前沒有顯示「等待 Aegis 審核白名單」，看起來可能像卡住。之後另開 PR。
- **gas 不足的提示**：後台例外佇列只顯示錯誤碼；要顯示「請 Aegis 補測試 CFX，補足後換新 referenceId 重送」需要改 GraphQL 與 admin。
- **正式環境的錢包**：v0.11 說正式環境的營運錢包另外交付；v0.10 時 custodian 曾經改由 Aegis 持有、不帶 `walletId`。到時候多一個 `CmtatRoleLayout` 值，並把 custodian 的來源改掉即可，現有設定不受影響。
- **CLAUDE.md 的版本說明**：workspace 的 CLAUDE.md（不在任何 repo）已改成「docs 有 guide v0.6、v0.7、v0.11；mockserver 的 main 是 v0.7，mockserver#1 改成 v0.11」。mockserver#1 合併後再改成 main 是 v0.11。
- **Dev 的入口 413 可能是 EPIPE**：真的代理若在 client 送完 body 前就回 413 並關連線，DigiQuick 會收到連線錯誤（`TRANSPORT_ERROR`）而不是 413，照可重試的錯誤處理。實際上 DigiQuick 的 body 都遠小於 16 MB，不會遇到；Dev 聯測時可以確認一次。
- **Step 5 驗收**（預計 2027/1/20–28）：在 Dev 從開戶跑到贖回，總供給與持有人餘額歸零，並核對一筆 `FAILED`。e2e 腳本可以先在本機演練。

## 6. 審核修正（digiquick-api#65，`ddeab4e`）

第一次審核（code-review）找到 6 項，都不是合併阻擋：

| # | 問題 | 處理 |
| --- | --- | --- |
| 1 | V0_11 的代幣仍用原本的 `BATCH_SET_ALLOWLIST`／`SET_ALLOWLIST` 送出，沒看 `roleLayout` | **不改**：指南 v0.11 §7.3 ⑪ 的端點（`POST …/calls`）與 body 不變，簽署的錢包由 Aegis 依角色決定；DigiQuick 原本就等 `COMPLETED` 才發行 |
| 2 | `requestTarget` 丟一般 Error，`submitOne` 當成連線錯誤一直重試，進不了例外佇列 | `VaultInvalidPathError`；送單時直接 `SUBMISSION_REJECTED`（`INVALID_REQUEST_PATH`） |
| 3 | `/v1/` 前綴在解析 `..` 之前檢查，`/v1/../healthz` 能通過 | 改成對每個片段檢查，有 `.`／`..`（含 `%2e`）就拒絕 |
| 4 | 合併 `//` 會吃掉空片段，空 id 送到別的端點 | 不合併，有空片段就拒絕 |
| 5 | 撤銷再重跑 migration 會把 v0.11 部署的代幣標成 `V0_7` | `down()` 在有這種代幣時拒絕 |
| 6 | entity 的預設值寫死 `'V0_11'` | 用 `CURRENT_ROLE_LAYOUT`；常數移到 entity |

修正後 lint、兩個 build、所有測試再跑一次，結果見第 3 節。

## 7. 審核修正（mockserver#1，`885f261`）

第一次審核（code-review）找到 7 項，前 3 項建議合併前修：

| # | 問題 | 處理 |
| --- | --- | --- |
| 1 | **不驗簽就能呼叫 `/v1`**：是否為控制端點改用原始 path 判斷，但 URL 解析會處理 `..`，`/mock/../v1/clients/{id}/cmtat/tokens/{t}/calls` 跳過入口、body 檢查、驗簽與 scope 直接建單（202）。改版前用解析後的 path 判斷，會回 401 | 原始與解析後的 path 都在 `/mock/` 底下才是控制端點；`/mock/../v1/…`（含 `%2e%2e`）回 401 |
| 2 | 入口在改寫前檢查前綴，路由用改寫後的 path：`/v1/../mock/state` 打到控制端點、`/v1/../healthz` 回 200 | 改用改寫、解析後的 path 檢查前綴；路由也不讓 `/v1` 的請求配到 `/mock/` 路由 |
| 3 | `examples/vault-client.js` 的 `new URL(path, baseUrl)` 吃掉 base URL 的 path 前綴 | 先接字串再解析；簽章扣掉前綴，從 `/v1` 開始（同改版前） |
| 4 | 不存在的路由收到不合格的 body 回 400，不是 404 | 先確認路由，再檢查 body |
| 5 | `/mock/*` 超過 16 MB 回入口的純文字 413 | 回 JSON 413 `PAYLOAD_TOO_LARGE` |
| 6 | 入口限流的計數表只增不減，`/mock/reset` 不清空 | 放進 state（reset 清空、`/mock/state` 不列）；超過 256 筆時清掉過期的 |
| 7 | `PATCH /mock/config` 不檢查 `ready`、`ingressRateLimitPerSec` 的型別（`"false"` 也收） | `ready` 必須是布林值，`ingressRateLimitPerSec` 必須是 >= 0 的整數 |

- #1 只影響 mock，但會讓「不帶簽章要 401」的測試失去意義。
- 新增 3 個測試涵蓋 7 項。reset 的測試第一次跑就遇到前一個測試在同一秒留下的計數（正是 #6），改成先清空、確認限流會擋、再確認 reset 後不擋。
- 修正後 `npm test` 15/15；digiquick-api#65（`ddeab4e`）的 mockserver 整合測試 vault 22、CMTAT 31、開戶 15 全部通過；e2e 完整流程 12/12。

## 8. 審核修正（本文件 #6）

審核本文件時對照了程式碼與指南，前兩項其實是程式碼的問題：

| # | 問題 | 處理 |
| --- | --- | --- |
| 1 | `requestTarget` 只用 `/` 切片段，URL 解析卻把 `\` 當成 `/`：`/v1/clients/a\..\../cmtat/x` 變成 `/v1/cmtat/x` 送出 | digiquick-api `c070e0b`：path 有字面的 `\` 就拒絕（`%5C` 照常） |
| 2 | mock 用 URL 解析判斷前綴與路由，把 `%2e` 當成點；指南 §3.6 說 `%2e` 原樣通過代理 | mockserver `5d9ef6c`：只照代理的改寫（`forwardedPath`）判斷與路由。`/mock/%2e%2e/v1/me` 是 `/mock/` 的 path，回 404，碰不到 `/v1` |
| 3 | 文件沒寫 mock 的服務端 JSON 413（1 MB、條款 15 MB） | mock 原本就有，第 2 節補上 |
| 4 | §3.7「不用改」，但大的條款 PDF base64 後會超過 15 MB | **不成立**：上傳前就限制 10,000,000 bytes（base64 約 13.4 MB）。第 0 節補上說明 |
| 5 | 拒絕結尾的 `/` 比指南嚴格 | 刻意的，第 1 節寫明原因 |
| 6 | CLAUDE.md 的 docs 版本現在就過時 | 已改（第 5 節） |

- 重跑時 digiquick-api 的 vault 整合測試偶爾在入口 413 失敗（EPIPE）：mock 看 `Content-Length` 就先回 413 並關連線，client 還在送 body。這在今天之前就有，改成讀完 body 才回（mockserver `5d9ef6c`），之後連跑 5 次都通過。
- 修正後：mockserver `npm test` 15/15；digiquick-api 單元 286、vault 22、CMTAT 31、開戶 15，lint 與兩個 build 通過。
