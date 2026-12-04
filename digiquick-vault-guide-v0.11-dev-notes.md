# DigiQuick 冷錢包串接：依串接指南 v0.11 修改的開發紀錄

- 日期：2026-12-04
- 依據：[串接指南 v0.11](digiquick-integration-guide-v0.11.md)（Dev 聯測草稿），與 [v0.7](digiquick-integration-guide-v0.7.md) 比對
- 流程：[DigiQuick 開發流程](digiquick-development-workflow.md)
- Repo 與分支：
  - `mockserver`：`feature/guide-v0.11`，從 `origin/main`（`a10f22a`）開；commit `1c6e037 依串接指南 v0.11 更新 mock`
  - `digiquick-api`：`v2/feature/vault-guide-v0.11`，從 `origin/v2/develop`（`62c2266`，已含 M11）開；commit `d43a8d9 冷錢包串接改依指南 v0.11：ALLOWLIST 給 custodian、簽最終的 request target`
  - `dacc_chainfusion_docs`：e2e 腳本的 README 改以 v0.11 為準（PR #5 的 `aac8892`）
- PR：[mockserver#1](https://github.com/huangsq1975/mockserver/pull/1)（base `main`）、[digiquick-api#65](https://github.com/DigitalAssetClearingServiceLimited/digiquick-api/pull/65)（base `v2/develop`）、[dacc_chainfusion_docs#5](https://github.com/huangsq1975/dacc_chainfusion_docs/pull/5)，說明互相連結
- 狀態：已開 PR，等待審核。lint、build、完整測試通過；e2e 完整流程（開戶到贖回）在 mockserver、digiquick-api 的 v0.11 分支上 12/12 通過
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
| 驗簽前檢查請求內容 | §3.7 | 不用，DigiQuick 一律送 `application/json` 的 UTF-8 |
| 入口的純文字 413、429 | §3.8 | **要**：錯誤碼的記法（第 1 節） |
| `Cache-Control: no-store`、`/healthz` 格式 | §3.9、§12 | 不用，DigiQuick 不呼叫 `/healthz` |
| §5.1 的 `delayed`、區塊欄位，§10.5 告警 webhook，持有人快照 | | 不做，Aegis 還在規劃 |

## 1. digiquick-api

### 角色分工（`core/cmtat/models/cmtat-setup.ts`）

- `CmtatRoleLayout`：`V0_7`（maker：`MINTER`、`BURNER`、`ALLOWLIST`；custodian：`PAUSER`、`ENFORCER`、`ERC20ENFORCER`）、`V0_11`（maker：`MINTER`、`BURNER`；custodian：`ALLOWLIST`、`PAUSER`、`ENFORCER`、`ERC20ENFORCER`）。
- `ROLE_GRANTS_BY_LAYOUT`、`roleGrants(layout)`（不認得的值丟錯，不猜）；`CURRENT_ROLE_LAYOUT = V0_11`。原本的 `ROLE_GRANTS` 拿掉。
- `expectedRoles(layout, wallets)`：多一個參數。`CmtatSetupService` 的四個呼叫（授權、驗證、重新開始讀鏈上、重新開始補授權）都用該設定的 `roleLayout`；`start` 建立時寫 `CURRENT_ROLE_LAYOUT`。
- 白名單（M7 `BATCH_SET_ALLOWLIST`、M8 取消、M10 轉讓的 `SET_ALLOWLIST`）的請求格式不變，簽署的錢包由 Aegis 依角色決定，DigiQuick 不用改。

### 資料（migration `1789000013000-AddCmtatRoleLayout`）

- `CmtatTokens.roleLayout varchar NOT NULL DEFAULT 'V0_11'`，CHECK `CHK_CmtatTokens_roleLayout`（`V0_7`、`V0_11`）。
- 回填：已有 `cmtatTokenId` 的（已部署）是 `V0_7`；其他是還沒部署的，維持 `V0_11`，部署時就用新分工。
- **假設**：已部署的代幣都是照 v0.7 授權的。如果 Dev 上有已部署、但後來在 Aegis 端改成新分工的代幣，要手動把該列改成 `V0_11`，否則鏈上檢查會失敗（`ROLES_NOT_GRANTED`）。
- `down()`：刪除欄位。
- `roleLayout` 沒有放進 GraphQL，前端不用 codegen。

### 簽章（`core/vault/services/vault-signer.ts` 的 `requestTarget`）

- 原本 `VaultApiClient.send` 簽傳進來的字串，再交給 axios 送出。呼叫端都用 `URLSearchParams`／`encodeURIComponent` 組，所以目前不會出錯，但沒有保護：
  - query 有字面的 `;` 時，代理改成 `&` 再驗簽 → 401。
  - axios 0.26 用舊的 `url.parse`，會再跳脫 `|`、`^`、`` ` ``、`{`、`}`、`'` 等字元 → 送出的與簽的不同 → 401。
- 現在 `send` 先用 `requestTarget(path)` 整理成 Aegis 實際收到的字串，**簽這個字串、也送這個字串**：
  - `new URL(path, …)` 取 `pathname + search`（編碼中文與空格、解析 `.`／`..`）
  - 合併 path 的 `//`
  - query 的字面 `;` → `%3B`
  - 跳脫 `url.parse` 會跳脫的字元
  - 不是 `/v1/` 開頭、或含 `#` → 丟錯（程式錯誤，不送出）
- 已編碼的字串整理後不變，所以既有的 referenceId 查詢、分頁 cursor 都不受影響。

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
| §3.6 代理 | 新檔 `src/ingress.js`：`forwardedTarget` 改寫後才路由與驗簽；`#` → 純文字 400；前綴不是 `/v1/`、`/healthz` → 純文字 404；`/v1/` 底下大小寫不符 → JSON 404 |
| §3.7 請求內容 | 驗簽前檢查，400 帶 `details.reason`；JSON 語法錯誤、最上層不是物件或陣列 → 400 沒有 `details`；BOM 略過但簽章涵蓋 |
| §3.8 入口 | 16 MB 以上純文字 413；`MOCK_INGRESS_RATE_LIMIT_PER_SEC` > 0 時依來源位址的純文字 429（`Retry-After: 1`）；都沒有 `X-Request-Id` |
| §3.9、§12 | 服務的每個回應帶 `Cache-Control: no-store`、`X-Request-Id`；`/healthz` 回 `{ success, data: { status: "ok" } }`，`MOCK_READY=false` → 503 |
| 範例與文件 | `examples/vault-client.js` 改成 §3.3 的寫法；`examples/full-flow.js` 把 `ALLOWLIST` 給 custodian；README、`package.json` 版本改成 v0.11 |

- `/v1/me` 的欄位原本就跟 §9 一致，沒改。mock 的 `kytRequiredNetworks` 預設是全部網路，Dev 是 `[]`；要一樣時設 `MOCK_KYT_REQUIRED_NETWORKS=`（e2e 腳本有設）。
- 新的設定都可以用 `PATCH /mock/config` 在執行中改（`roleLayout`、`ingressRateLimitPerSec`、`ready`）。

## 3. 測試

| 項目 | 結果 |
| --- | --- |
| mockserver `npm test`（Node 18） | 12 通過，新增 5 個：v0.11 角色與舊分工代幣、gas、§3.6、§3.7、§3.8／§3.9／§12 |
| api `yarn lint`、`yarn build main`、`yarn build listener` | 通過 |
| api 單元測試 | 286 通過；新增 `requestTarget` 6 個、入口 413／429 2 個、兩種分工 2 個 |
| CMTAT 整合測試（Node 18，mockserver `feature/guide-v0.11`） | 31 通過。新增：新設定 `ALLOWLIST` 給 custodian、mock 上也是；`V0_7` 的設定授權與檢查都照舊分工；admin 錢包 gas 不足 → 例外佇列、同 referenceId 被擋、補足後 `-r1` 部署成功；migration 回填與 CHECK |
| vault 整合測試 | 23 通過。新增：中文與空格、`;`、`.`／`..`、`//`、axios 會跳脫的字元，簽章都通過（200）；照舊做法送字面 `;` → 401；入口 429 等過 `Retry-After` 後成功；入口 413 記成 `HTTP_413`、不佔用 referenceId |
| 開戶整合測試 | 15 通過 |
| 其他整合測試（Node 16） | notification 11、lifecycle 11、offering 12、allocation 10、settlement 23、bond 14、company 43 全部通過 |
| e2e 完整流程（`e2e/vault-full-flow/run.sh`） | 12/12 通過，第 5 步 `ALLOWLIST→CUSTODIAN`，20 筆請求全部 `COMPLETED`，對帳 `MATCHED` |

- settlement 有一個 M9 migration 測試會逐一撤銷最新的 migration，多了 `AddCmtatRoleLayout` 後改成撤銷四次（同 M11 時的做法）。這也順便驗證了新 migration 的 `down()`。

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
- **CLAUDE.md 的版本說明**：workspace 的 CLAUDE.md 還寫著 mockserver 是 v0.7、docs 只有 guide v0.6，mockserver#1 合併後要更新。
- **Step 5 驗收**（預計 2027/1/20–28）：在 Dev 從開戶跑到贖回，總供給與持有人餘額歸零，並核對一筆 `FAILED`。e2e 腳本可以先在本機演練。
