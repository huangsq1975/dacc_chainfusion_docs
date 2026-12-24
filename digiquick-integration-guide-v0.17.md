# 冷錢包 Open API 串接指南（DigiQuick）

- 版本 v0.17 聯測草稿，2026-12-23
- 適用環境：DigiQuick 串接與驗收環境（ag-stg，Conflux eSpace testnet），之後的正式環境同一套契約（第 13 節）。

**交付節點**　Step 2～5 都已上 Dev（Step 4 於 2026-12-16：條款、部署、角色、白名單申請、發行與銷毀、burn and mint、合約資訊、代幣與持有人查詢、投資人提領、錢包的鏈上餘額；Step 5 於 2026-12-23：Aegis 後台的 Open API 管理頁、異常請求處理、維護模式，以及代幣的角色分工模式查詢）。Aegis 已在內部環境用同一套 API 走完一次部署到贖回的流程（含鏈上失敗與 webhook 核對）。DQ 的實際串接與開戶到贖回的全流程驗收在 ag-stg 進行，Open API 會隨該環境的版本發布上線，時間另行通知；憑證在那時依 DQ 提供的固定 IP 與 webhook URL 核發（第 2 節）。

**分工模式：一律是 `CUSTODIAN_HELD`**　之後經 Open API 部署的代幣（ag-stg 與正式環境）都是正式託管模式 `CUSTODIAN_HELD`，請以這個模式實作：

- DQ 以發行方建立 admin、maker（與選用的發行持有）錢包；**不用建 custodian 錢包**。
- `ALLOWLIST`、`PAUSER`、`ENFORCER`、`ERC20ENFORCER` 由 Aegis 名下的 custodian 營運錢包持有，Aegis 替每個發行方、每條鏈建一個；這四個角色的 `GRANT_ROLE` **不帶** `walletId`。`MINTER`、`BURNER` 給 maker，照常帶 `walletId`。
- 白名單申請由 Aegis 審核後，由 custodian 營運錢包簽署、gas 由 Aegis 付。
- 流程見第 7 節，細節見第 14 節。授權前一律以代幣的 `roleModel` 確認（§9）。

## 修訂紀錄

| 版本 | 日期 | 內容 |
|---|---|---|
| v0.1 | 2026-11-20 | 初版 |
| v0.2 | 2026-11-20 | 每個發行方、每位投資人各是一個客戶；路徑 `/v1/clients/{clientId}/…` |
| v0.3 | 2026-11-22 | 發行方也由 DigiQuick 用 API 申請；金鑰可以由 Aegis 產生或由你們提供公鑰；發行方可以把投資人自己的外部地址當 CMTAT 對象（allowlist、銷毀）；錯誤回應加 `retryable`；webhook 改「至少送一次」；寫清楚同時送出時可能的結果 |
| v0.4 | 2026-11-22 | webhook 改成「送達可能亂序，用 seq 判斷新舊」；`TIMEOUT` 不再是最終狀態；寫清楚同時送出時本金、鎖定與 gas 的結果；KYT 沒有評分時回 502；持有人每頁 25 筆 |
| v0.5 | 2026-11-22 | 結果不明的請求改由 Aegis 處理後標記失敗（`REQUEST_ABANDONED`），之後用新的 referenceId 重送；同時送出的結果改成依「合計是否超過可用量」說明；webhook 接收範例把去重與 seq 比較放在同一個交易 |
| v0.6 | 2026-11-23 | 結果不明的請求處理後只會有一個最終狀態（`REJECTED` 或 `FAILED／REQUEST_ABANDONED`）；同時送出的結果改成「其他執行條件成立時可以成功」；webhook 接收範例改成實際可執行的寫法；審核進度（`review.aegisStage`）用查詢取得，不另發 webhook |
| v0.7 | 2026-11-25 | §7.2 新增機構投資人申請範例及舊版預設值。§7.3 補上 CMTAT 部署 body、六個角色與 decimals。 |
| v0.8 | 2026-11-26 | **§3.3 簽章範例改正**：v0.7 先簽呼叫者給的字串、再交給 `fetch`，query 含中文或空格時，`fetch` 送出的與簽章的不同，會得到 401；新範例先構造最終 URL，簽 `pathname + search`，同一個 URL 交給 `fetch`，並保留 HTTP status、容許非 JSON、依 `Retry-After` 重試。新增 §3.6 可簽章的 request target（query 的 `;` 要寫成 `%3B`、path 不含 `//`、`.`、`..`、不含 `#`、路徑區分大小寫）、§3.7 請求內容限制（只收 UTF-8 的 `application/json`、不可壓縮、大小上限 1 MB／條款 15 MB、這些檢查早於認證、400 的 `details.reason`）、§3.8 入口直接回的 413／429（可能不是 JSON）與應用程式 429 的差別、§3.9 回應標頭（`Cache-Control: no-store`、`X-Request-Id`）。§2 補公鑰格式；§3.5 認證失敗補上限流與 404 的說明；§9 補 `/v1/me` 回應欄位；§11 補 400、413、429 說明；§12 補 `/healthz`；§7.3 補條款上傳的 body 與大小。 |
| v0.9 | 2026-11-27 | §3.8 補上入口 413、429 在 dev 的實測格式（純文字、沒有 `Content-Type` 與 `X-Request-Id`；429 帶 `Retry-After: 1`）；§2 寫明已過期但未撤銷的憑證仍占名額；§13 補 dev 的 base URL 與連線限制。 |
| v0.10 | 2026-11-27 | **custodian 錢包改由 Aegis 建立並持有**：每個發行方、每條鏈一個，建好後出現在 `GET /v1/clients/{issuerId}` 的 `cmtatCustodianWallets`；發行方只建 admin、maker、發行持有三個錢包（§7.1、§7.2）。**`ALLOWLIST` 移到 custodian**：maker 只剩 `MINTER`、`BURNER`；`GRANT_ROLE` 的 `ALLOWLIST`、`PAUSER`、`ENFORCER`、`ERC20ENFORCER` 不帶 `walletId`（§7.3、§8）。**白名單改成申請**：`SET_ALLOWLIST`／`BATCH_SET_ALLOWLIST` 仍用 `/calls`，由 Aegis 審核後以 Aegis custodian 錢包簽署，gas 由 Aegis 付（§7.3、§7.4、§8）。token 的 `roles` 多了 `walletKind`（§9）；新增 `CMTAT_CUSTODIAN_WALLET_NOT_READY`、`CMTAT_CUSTODIAN_GAS_INSUFFICIENT`（§11）。§7.3 補每一步要等前一步完成的條件、REVOKE 與換錢包的做法；§7.6 分清楚 409（不佔用 referenceId）與 422（佔用）。（同日補：換錢包改成先撤再授；緊急停用時的 `SIGNER_DISABLED`；只適用經 API 部署的代幣。） |
| v0.10 補充 | 2026-11-30 | 明列一期只涵蓋新部署的代幣（§1.2、§7.3），補充白名單審核與結果查詢（§7.3、§8），加入金額換算範例（§4）。區分 Aegis 內部延遲告警與仍待確認的查詢欄位、快照及 webhook（§5.1、§9、§10.5）。 |
| v0.11 | 2026-12-01 | Dev 新部署代幣改用發行方建立的 custodian 測試錢包，更新角色、簽名、測試 CFX、查詢與重送方式。新增 Step 5 全流程驗收。 |
| v0.12 | 2026-12-04 | Step 2 上 Dev。新增 §1.4 目前開放的範圍與 Step 3 之前的限制、§5.2 Step 3 之前怎麼確認完成（建錢包等操作的 `GET /v1/requests/{referenceId}` 停在建單當下的狀態）。§4 補列表分頁與查詢參數；§6 補冪等 409 的各種情況（含第一次回 422 的重送、哪些錯誤不佔用 referenceId）；§7.1 寫明 API 客戶錢包的入金在 Step 3 之前不會入帳，Step 3 改由 DQ 收通知後代客戶申報；§7.2 補申請與錢包的欄位規則（`countryOfCitizenship` 只收已分配的 ISO 3166-1 alpha-2 大寫代碼，英國是 `GB`）、自動核准的重試、partner 停用後申請轉人工；§9 `onChainAmount` 在 Step 4 之前為 null、`GET /v1/clients` 列出已停用的連結；§11 `KYT_UNAVAILABLE` 至少隔 5 分鐘再重送；§12 標出各端點開放的 Step。（12/07 補：Dev 測試憑證在 Step 2、3 一起交付時提供，金鑰由 Aegis 產生，DQ 先提供固定對外 IP 與 webhook URL。） |
| v0.13 | 2026-12-08 | Step 3 上 Dev。拿掉 §1.4 的「Step 3 之前」限制與 §5.2 的替代確認方式：`GET` 跟著審核與執行更新，與 webhook 一致；建錢包請用 `result.walletId`（`walletId` 等於 `requestId` 不是對外契約）。新增 §7.7 入金（`DEPOSIT_DETECTED` → 申報 → Aegis 審核 → 入帳）與入金查詢、申報端點；§10 webhook 契約定案（body 欄位、`DEPOSIT_DETECTED`、啟用前已產生的通知、補查與重送的欄位與錯誤）；§6 `409 DUPLICATE_REQUEST` 的 `data.result` 改成目前的狀態；§11 新增 `DEPOSIT_NOT_DECLARABLE`、`WEBHOOK_DELIVERY_SKIPPED`、重送的 429、申報可重送的 500；§12、§13 標出 Step 3 端點。（12/09 補：Dev 憑證 Dev 測試憑證 建立（金鑰由 Aegis 代為產生、私鑰交給 DQ），IP 先用 Aegis 辦公室、webhook 先用 DQ 指定的 webhook.site。） |
| v0.14 | 2026-12-16 | **Step 4 上 Dev**。§1.4、§12、§13 改成 Step 4 已開放；§2 CMTAT 與提領需要的權限。依實作補上：§7.3 條款上傳的回應欄位與不冪等、部署的錯誤（哪些佔用 referenceId）；§7.4 提領的欄位、檢查順序（帳上餘額、提領白名單、合約是否允許轉移都在估 gas 之前）與錯誤；§7.6 同一個錢包同時兩筆提領的結果、角色指派在審核中被 KV 逾時（沒有簽章）視同失敗、簽章失敗處理期間同一個角色仍被佔用；§8 欄位規則（金額小數位數、`SET_*` 的 `value`、後台專用 action、`details.reason`）與檢查順序；§9 錢包詳情的 `onChainAmount`（列表為 null、讀不到的資產為 null）、代幣列表不讀鏈、單一代幣讀不到的部分為 null、持有人查詢的參數與「託管類型只列帳上持有該代幣的錢包」、`cmtatTokenId` 的格式；§11 `INSUFFICIENT_GAS_FEE` 也可能來自估 gas、`FEE_ESTIMATE_REJECTED`／`FEE_ESTIMATE_UNAVAILABLE` 的區分；`failure.message` 只有固定文字。 |
| v0.15 | 2026-12-17 | 新增第 14 節**正式託管模式**（營運錢包；Aegis 已開發完成，尚未在任何環境開放）：哪些代幣適用、custodian 組角色不帶 `walletId`、白名單申請由 Aegis custodian 錢包簽署並付 gas、查詢的 `walletKind: "CUSTODIAN_WALLET"` 與 `cmtatCustodianWallets`、換錢包與緊急停用。§11 補 `CMTAT_CUSTODIAN_WALLET_NOT_READY`、`CMTAT_CUSTODIAN_GAS_INSUFFICIENT` 與 `failure.code` `SIGNER_DISABLED`（只在正式託管模式出現）。Dev 的聯測契約（第 7、8 節）不變。 |
| v0.16 | 2026-12-23 | 依 Step 5 與營運錢包第一期的實作校正：§3.8、§11 補 `503 MAINTENANCE`（Aegis 換版或維護時回，帶 `Retry-After`，同一個 referenceId 稍後重送）；§1.2 的「正式環境另行提供說明」改指向第 14 節；§14.1 正式託管模式下不能綁 custodian 錢包的發行方部署回 `422 ACTION_NOT_ALLOWED`（連結已停用時是 404）；§14.6 換錢包途中的 GRANT 可能回 `409 REQUEST_IN_PROGRESS`（重試會指向新錢包），`SIGNER_DISABLED` 也用在「GRANT 給已停用的 custodian 錢包、已核准還沒送出」的單。Dev 的聯測契約（第 7、8 節）不變。 |
| v0.17 | 2026-12-23 | Step 5 上 Dev：代幣（列表與單筆）多了 `roleModel`，`/v1/me` 多了 `cmtatDeployRoleModels`（每條鏈現在新部署的分工模式），§9、§7.3 ⑨、§14 寫明部署前與授權前怎麼判斷要不要帶 `walletId`；§9 補 Aegis 停用 client 連結後不能恢復、`externalId` 也不會釋放；§3.8 維護模式也擋查詢、要重新簽章、`/healthz` 的 `NOT_READY`。同日依審查校正：§7.3 ⑨、§8 依三種分工模式寫清楚角色分組與 `walletId`、白名單由誰簽；client 連結停用後的行為與重新申請（新的 `clientId`，資產不移轉）；`cmtatCustodianWallets` 的意義；§14.6 換錢包只撤銷已指派的角色、等新地址成為 current 才授權；§14.4 兩種 gas 不足的錯誤碼、強制轉移與停用合約由 admin 簽、`SIGNER_DISABLED` 的重送；部署的 `ACTION_NOT_ALLOWED`；入金申報 `502 KYT_UNAVAILABLE` 不佔用 referenceId。同日再改（Allen 決定）：之後經 Open API 部署的代幣一律是 `CUSTODIAN_HELD`，DQ 的串接與全流程驗收在 ag-stg（DQ 沒有使用過 Dev）。開頭、§1.2～§1.4、§2 的憑證、§7.1～§7.3 的流程與範例、§9、§13、§14 都改成以 `CUSTODIAN_HELD` 與 ag-stg 為準：不用建 custodian 錢包，custodian 組四個角色不帶 `walletId`，白名單由 Aegis 的營運錢包簽署並付 gas；§8 的簽名錢包、§2 分兩階段核發憑證（第二階段換成含六個 scope 的新憑證）、部署前必須確認是 `CUSTODIAN_HELD`；ag-stg 只隨正式出版換版，由自動代審服務完成審核與批次簽章。 |

## 1. 冷錢包 Open API 提供什麼

### 1.1 主體怎麼對應

| DigiQuick 的主體 | 冷錢包裡 |
|---|---|
| DigiQuick 平台 | 一個 **partner**，一組 API 憑證，可以代表底下所有已連結的客戶 |
| 每個發行方公司 | 一個**發行方客戶**（company） |
| 每位個人投資人 | 一個投資人客戶（INDIVIDUAL） |
| 每家機構投資人 | 一個投資人客戶（COMPANY） |

- 發行方和投資人客戶都由 DigiQuick 用 API 申請，Aegis 核准後建立。Aegis 也可以替 DigiQuick 設成自動核准，API 與結果相同，只是不用等人；但新錢包仍然要 Aegis 核准。
- 這些客戶都只透過 API 操作，沒有可以登入冷錢包前台的使用者。
- 呼叫時在路徑指定客戶：`/v1/clients/{clientId}/…`。申請時帶的 `externalId`（你們自己的 ID）會在查詢與 webhook 中帶回。
- 發行方可以操作投資人的託管錢包與投資人自己的外部地址（例如發行代幣給投資人、銷毀投資人的代幣）；發行方之間、投資人之間不能互相操作。

### 1.2 能做的事

| 類別 | 能做的事 |
|---|---|
| 客戶 | 申請發行方與投資人客戶、查詢已連結的客戶 |
| 錢包 | 建立託管錢包、登記投資人自己的外部地址、把外部地址加進託管錢包的提領白名單 |
| CMTAT | 上傳條款、部署、指派角色、申請 allowlist（由 Aegis 審核並執行）、發行、銷毀、burn and mint、修改合約資訊 |
| 提領 | 投資人把代幣提領到自己的外部地址 |
| 入金 | 查詢錢包偵測到的入金、代客戶申報入金（Aegis 審核後入帳） |
| 查詢與通知 | 錢包與餘額、合約與持有人鏈上狀態、請求進度；webhook |

本版適用於透過 Open API 新部署的代幣，分工模式一律是 `CUSTODIAN_HELD`（custodian 組歸 Aegis 的營運錢包，第 14 節）。既有代幣（含 USDSN27）沿用部署時的角色分工。

### 1.3 跟熱錢包最大的不同

- **每一筆錢包與代幣操作都要經過 Aegis 審核**才會執行，API 只負責發起。ag-stg 由 Aegis 的自動代審服務完成審核與批次簽章（§1.4）；正式環境由 Aegis 人員依營運流程審核。兩個環境的 API、狀態與 webhook 契約相同。客戶申請則依 Aegis 替 DigiQuick 設定的模式：人工核准或自動核准。
- **寫入是非同步的**：建立成功回 `202`，結果等 webhook 或查詢；正式環境是離線簽章，一筆可能要好幾個小時。
- 暫停、凍結、強制轉移、停用合約只能由 Aegis 在後台操作，發生在你們的代幣上時會收到 webhook。
- **白名單由 Aegis 把關。** DQ 送出 `SET_ALLOWLIST`／`BATCH_SET_ALLOWLIST` 申請。Aegis 核准後，由該代幣持有 `ALLOWLIST` 的 Aegis custodian 營運錢包簽署並支付 gas。
- 新錢包一律要 Aegis 核准；客戶申請在人工核准模式下也要等 Aegis。投資人多時要預留作業時間。

### 1.4 串接環境（ag-stg）

第 12 節的端點都會開放。在 ag-stg 請注意：

- CMTAT 與提領需要 `CMTAT_WRITE`、`WITHDRAWAL_WRITE`；憑證沒有這兩個權限時回 `403`（第 2 節）。
- 錢包資產的 `onChainAmount` 只有單筆錢包查詢會讀鏈，列表一律為 `null`（§9）。
- 不要求 KYT（`/v1/me` 的 `kytRequiredNetworks` 為空陣列），Conflux testnet 的地址沒有評分也會受理。
- 新部署的代幣是 `CUSTODIAN_HELD`（`/v1/me` 的 `cmtatDeployRoleModels` 會顯示，§9）。
- **交易簽章是批次處理**：Aegis 會在這個環境自動核准 DigiQuick 送來的單並處理批次簽章，實際處理時間在環境開放時通知；進度照第 5 節查詢或等 webhook，不用另外通知 Aegis。
- 測試 CFX 由 Aegis 補入 admin、maker 與要提領的投資人錢包（custodian 營運錢包的 gas 由 Aegis 負責）；入金要由 DQ 申報才會入帳（§7.1、§7.7）。
- Aegis 換版或維護時可能短暫回 `503 MAINTENANCE`（§3.8），照 `Retry-After` 用同一個 referenceId 重送。

## 2. 接入前準備

| # | DigiQuick 準備 | Aegis 提供 |
|---|---|---|
| 1 | 二選一：(A) 自己產生 RSA 金鑰，給 Aegis **公鑰**；(B) 請 Aegis 產生，Aegis 會給你們一次私鑰檔 | API key（以及 B 的私鑰檔） |
| 2 | 後端固定對外 IP | — |
| 3 | 接收 webhook 的 HTTPS URL | webhook secret（只給一次） |
| 4 | 需要的權限（3.4） | 各環境 base URL |

**憑證**：ag-stg 的憑證在 Open API 上線時核發，內容如下表（Aegis 2026-12-09 曾在內部 Dev 發過一組測試憑證，DQ 沒有使用，之後不再沿用；ag-stg 的憑證可以用同一把公鑰）：

| 項目 | 內容 |
|---|---|
| 名稱 | 核發時通知 |
| 金鑰 | 沿用 2026-12-09 交給 DQ 的 RSA 3072-bit 私鑰（Aegis 不保留副本；公鑰 SPKI SHA-256 指紋 `eec02a2afe502cfdccc4156ab4ba51af800035e809128eb61ca54a06237e15e4`），或 DQ 改用自己產生的金鑰（選 A） |
| scope | 分兩階段：(1) 先發 `READ`、`CLIENT_WRITE`、`WALLET_WRITE`、`WEBHOOK_MANAGE`；(2) 發行方核准、Aegis 建好該發行方對應鏈的 custodian 營運錢包後，另發一組**含全部六個 scope** 的新憑證（同一把公鑰、新的 API key），DQ 改用新的 API key，舊的由 Aegis 撤銷。兩組都屬於同一個 partner，已建的客戶、錢包、`referenceId` 都延續有效。憑證建立後權限不能修改（正式環境是否開放 `WITHDRAWAL_WRITE` 另行通知） |
| IP 白名單 | DQ 實際呼叫 ag-stg 的固定對外 IP（請提供）。入口另有網路存取限制，Aegis 會同時開放；兩邊都設定好之後才能連線 |
| 到期 | 最長一年 |
| webhook | DQ 提供的接收 URL；secret 設定時只顯示一次，由 Aegis 另外交付 |

API key、私鑰檔與 webhook secret 由 Aegis 另外交付，請不要放進程式碼庫或聊天紀錄。正式環境再依上表選擇 A 或 B。

```bash
# 選 A 時
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 -out dq-private.pem
openssl pkey -in dq-private.pem -pubout -out dq-public.pem   # 把 dq-public.pem 給 Aegis
```

- 建議選 A，私鑰不經過 Aegis。選 B 時 Aegis 不保存私鑰，遺失只能重新核發。
- 選 A 的公鑰格式：`rsaEncryption` 的 SPKI PEM（檔案開頭是 `BEGIN PUBLIC KEY`），金鑰長度 2048、3072 或 4096 bits。不接受 RSA-PSS 專用金鑰與 PKCS#1（`BEGIN RSA PUBLIC KEY`）。上面兩行指令產生的就是符合的格式。
- 憑證需要 Aegis 兩位主管（建立與核准）才生效；有到期日（最長一年）；同時最多 3 組有效的憑證，**已過期但還沒撤銷的也算在內**，要請 Aegis 撤銷才會空出名額。換金鑰時先切換到新的，再請 Aegis 撤銷舊的。

## 3. 請求認證

### 3.1 Header

| Header | 內容 |
|---|---|
| `X-Aegis-Api-Key` | API key（`ak_` 開頭） |
| `X-Aegis-Api-Timestamp` | Unix 秒（整數），跟伺服器相差不超過 5 分鐘（前後都算） |
| `X-Aegis-Api-Nonce` | 每次不同，16–64 字元，英數字、`-`、`_`；同一組憑證不可重複使用 |
| `X-Aegis-Api-Signature` | 簽章 |
| `Content-Type` | 有 body 時必填 `application/json`（UTF-8，見 3.7） |

- 來源 IP 必須在這組憑證登記的 IP 清單內。Aegis 看的是入口收到的來源位址，請求不需要、也不要自己帶 `X-Forwarded-For`。

### 3.2 簽章

1. 串接：`apiKey + timestamp + nonce + pathWithQuery + method + body`
   - `pathWithQuery`：**你實際送出的 request target**，從 `/v1` 開始、**含 query string**、不含 host；必須是 3.6 範圍內的寫法。
   - `method`：大寫。
   - `body`：送出的原始 bytes（UTF-8）；GET 為空字串。
2. RSA-PSS（SHA-256、MGF1 SHA-256、salt length 32）。
3. 標準 Base64。

**跟熱錢包唯一的差異：path 要包含 query string。**

簽章簽的是「送出去的字串」，伺服器也是拿收到的 request target 與 body bytes 驗證，所以**簽章與實際送出的內容必須逐字相同**。最常見的錯誤是：簽了一個字串，HTTP 函式庫在送出前又把它改寫（編碼中文、空格、改寫 `;`）。下面的範例先把 URL 序列化成最終形式，再簽、再送。

### 3.3 範例（Node.js 18 以上）

```ts
import crypto from 'crypto'

const API_KEY = process.env.AEGIS_VAULT_API_KEY!
const PRIVATE_KEY = process.env.AEGIS_VAULT_PRIVATE_KEY_PEM!
const BASE_URL = process.env.AEGIS_VAULT_API_BASE_URL!

export interface VaultResponse {
  status: number // HTTP status，一律先看這個
  requestId: string | null // X-Request-Id；入口（ingress）直接回的錯誤沒有
  retryAfterSeconds: number | null // Retry-After（秒）；沒有或不是整數時為 null
  json: any | null // body 是 JSON 才有；入口回的錯誤可能是純文字或 HTML（見 3.8）
  text: string // 原始 body
}

export async function callVault(
  method: 'GET' | 'POST',
  path: string, // 從 /v1 開始，路徑片段已編碼；query 請用 options.query 傳入
  options: { query?: Record<string, string>; payload?: unknown } = {},
): Promise<VaultResponse> {
  // 1. 先構造最終的 URL：URL 與 URLSearchParams 會編碼中文、空格、`;`（`;` 會變成 %3B）
  const url = new URL(path, BASE_URL)
  for (const [key, value] of Object.entries(options.query ?? {})) url.searchParams.append(key, value)

  // 2. 簽「序列化之後」的 pathname + search，也就是 fetch 實際會送出的 request target
  const pathWithQuery = url.pathname + url.search
  const body = options.payload === undefined ? '' : JSON.stringify(options.payload) // 簽的字串就是送出的字串
  const timestamp = Math.floor(Date.now() / 1000).toString()
  const nonce = crypto.randomUUID()
  const message = API_KEY + timestamp + nonce + pathWithQuery + method + body
  const signature = crypto
    .sign('sha256', Buffer.from(message, 'utf8'), {
      key: PRIVATE_KEY,
      padding: crypto.constants.RSA_PKCS1_PSS_PADDING,
      saltLength: 32,
    })
    .toString('base64')

  // 3. 把同一個 URL 物件交給 fetch，不要再用字串重組
  const res = await fetch(url, {
    method,
    headers: {
      'X-Aegis-Api-Key': API_KEY,
      'X-Aegis-Api-Timestamp': timestamp,
      'X-Aegis-Api-Nonce': nonce,
      'X-Aegis-Api-Signature': signature,
      ...(body ? { 'Content-Type': 'application/json' } : {}), // 有 body 一定要明確設定
    },
    body: body || undefined,
  })

  // 4. 先保留 status 與標頭，再容許 body 不是 JSON（入口直接回的 413、429 不是 JSON）
  const text = await res.text()
  let json: any = null
  try {
    json = JSON.parse(text)
  } catch {
    // 不是 JSON：只用 status 與標頭判斷
  }
  const retryAfter = res.headers.get('retry-after')
  return {
    status: res.status,
    requestId: res.headers.get('x-request-id'),
    retryAfterSeconds: retryAfter !== null && /^\d+$/.test(retryAfter.trim()) ? Number(retryAfter) : null,
    json,
    text,
  }
}

// 429 與 retryable 的錯誤才重試；每次重試都會在 callVault 內換新的 nonce 與 timestamp，
// 寫入請求的 referenceId 不變（放在 options.payload 裡）
export async function callVaultWithRetry(
  method: 'GET' | 'POST',
  path: string,
  options: { query?: Record<string, string>; payload?: unknown } = {},
  maxAttempts = 4,
): Promise<VaultResponse> {
  for (let attempt = 1; ; attempt++) {
    const res = await callVault(method, path, options)
    const retryable = res.status === 429 || res.json?.data?.retryable === true
    if (!retryable || attempt >= maxAttempts) return res
    // KYT_UNAVAILABLE 至少隔 5 分鐘再送（第 11 節），不適合在這裡短間隔重試，交給呼叫端排程
    if (res.json?.data?.code === 'KYT_UNAVAILABLE') return res

    // 有 Retry-After 就照它等；沒有（例如入口的 429）用指數退避加隨機
    const waitMs =
      res.retryAfterSeconds !== null
        ? res.retryAfterSeconds * 1000
        : Math.min(30_000, 1_000 * 2 ** attempt) * (0.5 + Math.random() / 2)
    await new Promise((resolve) => setTimeout(resolve, waitMs))
  }
}
```

用法：`await callVaultWithRetry('GET', '/v1/clients', { query: { kind: 'ISSUER', externalId: 'issuer-C001' } })`。

- **簽的是序列化之後的 `pathname + search`**：query 帶中文、空格（例如 `q=發行方 A`）時，`fetch` 會先把它們百分比編碼；如果簽的是你原本傳進來的字串，送出的與簽章的不同，結果是 `401`。不要自己拼接 query 字串；一定要拼的話，每個值先 `encodeURIComponent`，並確認沒有字面的 `;`（3.6）。
- 重試時換新的 nonce 和 timestamp，`referenceId` 不變。`fetch` 本身丟出例外（連線中斷、逾時，沒有 HTTP status）時，寫入請求也是用**同一個** `referenceId` 重送，不要換新的。
- 先看 HTTP status，再看 body：入口直接回的 413、429 不一定是 JSON（3.8），不能無條件 `res.json()`。
- `502 KYT_UNAVAILABLE` 雖然 `retryable` 為 true，但同一個地址沒有評分的結果會保留 5 分鐘，請至少隔 5 分鐘再用同一個 `referenceId` 重送（第 11 節）。

### 3.4 權限（scope）

| scope | 可以呼叫 |
|---|---|
| `READ` | 所有查詢 |
| `CLIENT_WRITE` | 申請客戶 |
| `WALLET_WRITE` | 建錢包、登記外部地址、加入提領白名單、申報入金 |
| `CMTAT_WRITE` | 條款、部署、合約操作 |
| `WITHDRAWAL_WRITE` | 提領 |
| `WEBHOOK_MANAGE` | webhook 補查、重送 |

### 3.5 認證失敗

| HTTP | code | 原因 |
|---|---|---|
| 401 | `UNAUTHORIZED` | API key、憑證狀態與到期、partner 狀態、IP、時間差、header 格式、簽章、nonce 重複。**所有原因的回應完全相同**，不會說明是哪一項 |
| 403 | `SCOPE_NOT_ALLOWED` | 沒有權限 |
| 404 | `NOT_FOUND` | 客戶沒有連結到你們、已停用，或資料不屬於該客戶；也包括不存在的路徑（路徑大小寫要與第 12 節完全一致，3.6） |
| 429 | `RATE_LIMITED` | 每個憑證每分鐘的請求數超過上限（預設 120，依環境設定），依 `Retry-After`（秒）等待；入口另有依來源位址的 429，見 3.8 |

- 401 排查：逐項對照你這端的設定（API key 與環境對應、憑證是否過期或被撤銷、來源 IP 是否在登記清單、系統時間是否準確、簽章的字串是否與送出的完全相同、nonce 是否重複使用）。仍找不到時，附上 `X-Request-Id` 聯絡 Aegis。
- 客戶被 Aegis 停用後，對該客戶的操作回 404；但已送出的請求仍可用 `/v1/requests` 查詢，webhook 照送。
- 限流只計算已通過驗簽的請求（簽章錯誤的請求先得到 401）。被限流的那一次請求使用過的 nonce 不能再用，重試要換新的 nonce（3.3 的範例每次都會換）。

### 3.6 可簽章的 request target

驗簽用的是 Aegis 的服務**收到**的 request target，也就是經過入口（代理）**之後**的樣子；你簽的是自己送出的字串。兩者必須逐字相同，所以 `pathWithQuery` 必須是不會被代理改寫的寫法：

| 項目 | 規則 |
|---|---|
| path | 不可含重複斜線 `//`；不可含 `.` 或 `..` 片段；特殊字元一律百分比編碼（`%2F`、`%20`、中文等原樣通過） |
| path 大小寫 | **區分大小寫**，必須與第 12 節完全一致（`/v1/me`；`/v1/ME`、`/V1/me`、`/HEALTHZ` 都不是有效路徑） |
| query | **不可含字面的 `;`，要寫成 `%3B`**；其他特殊字元一律百分比編碼 |
| 整個 request target | 不可含 `#`（片段不屬於 request target，請在送出前移除） |

- 原樣通過、不受影響：百分比編碼（`%2F`、`%2e`、`%00`、`%25`、`%20`、中文，大小寫不動）、path 內的字面 `;`、尾端的 `?`、空值參數（`e=`）。
- 3.3 的範例用 `URL`／`URLSearchParams` 組 query，`;` 會自動變成 `%3B`；自己拼字串或用其他語言時，請自行確認。

不符合時的結果（以 Aegis 內部環境的代理 Traefik 3.3.7 實測，ag-stg 使用同一套入口；正式環境的代理要另行實測，結果不同時會更新）：

| 寫法 | 結果 |
|---|---|
| query 含字面 `;`、path 含 `//`、path 含 `.`／`..` | 代理轉送時改寫了它們，Aegis 收到的與你簽的不同，驗簽失敗：`401 UNAUTHORIZED`（不說明原因） |
| 含 `#` | 代理直接回 `400`，請求不會到 Aegis 的服務（不是 Aegis 的 JSON 格式） |
| 路徑前綴不是 `/healthz` 或 `/v1/`（含前綴大小寫不符，如 `/V1/me`、`/HEALTHZ`） | 代理直接回純文字 `404`，請求不會到 Aegis 的服務 |
| `/v1/` 底下大小寫不符（如 `/v1/ME`） | `404 NOT_FOUND`（JSON），即使簽章有效 |

Aegis 不會放寬驗簽（不會把收到的字串再正規化後驗一次），所以不符合時的修正在你這一端。

### 3.7 請求內容的限制

帶 body 的請求（`Content-Length` 大於 0，或使用 `Transfer-Encoding`）一律要符合下列規則。**這些檢查在驗簽之前**：沒有簽章、或簽章錯誤的請求，也會得到下列 400／413，而不是 401；壞掉的 JSON、過大的 body 同樣先得到 400／413。簽章涵蓋的是你送出的原始 bytes，所以伺服器不會替你「修復」任何內容。

| 項目 | 規則 |
|---|---|
| `Content-Type` | 必須是 `application/json`。缺少或其他類型（`text/plain`、`application/x-www-form-urlencoded` 等）會被拒絕，GET 帶非 JSON 的 body 也一樣。GET 請不要帶 body |
| 編碼 | 只收 UTF-8。`Content-Type` 可以省略 `charset`，或明寫 `charset=utf-8`（大小寫不拘）；其他（`utf-16`、`iso-8859-1`、`utf8` 等）一律拒絕，不管 body 實際是什麼編碼。body 的 bytes 必須是合法的 UTF-8，無效的位元組序列會被拒絕，不會被換成替代字元後放行 |
| 壓縮 | 不可壓縮。`Content-Encoding` 只能省略或 `identity`（簽章涵蓋你送出的原始 bytes） |
| JSON | 最上層必須是物件或陣列；語法錯誤會被拒絕 |
| 大小 | 一般端點 body 上限 1 MB；上傳條款（`POST …/cmtat/terms-documents`）上限 15 MB（PDF 以 base64 放在 JSON 內）。超過回 `413 PAYLOAD_TOO_LARGE`；chunked 的 body 也一樣邊讀邊計 |
| UTF-8 BOM | 開頭的 BOM（`EF BB BF`）會被略過、請求照常處理，但**簽章涵蓋含 BOM 的原始 bytes**。建議不要送 BOM |

被拒絕時回 `400 VALIDATION_ERROR`，`data.details.reason` 如下（這個 API 不使用 415）：

| `details.reason` | 情況 |
|---|---|
| `UNSUPPORTED_CONTENT_ENCODING` | `Content-Encoding` 不是 `identity` |
| `UNSUPPORTED_CONTENT_TYPE` | 帶 body，但 `Content-Type` 缺少或不是 `application/json` |
| `INVALID_CONTENT_TYPE` | `Content-Type` 無法解析（例如 `application/json; charset`、`application/json;;`） |
| `UNSUPPORTED_CHARSET` | `charset` 參數不是 `utf-8`（重複宣告時，任何一個不是就拒絕） |
| `INVALID_UTF8` | body 的 bytes 不是合法的 UTF-8 |
| `BODY_NOT_READ` | 帶 body，但伺服器沒有讀進來（簽章無法涵蓋它，所以拒絕）；照上表送出的請求通常不會遇到 |

- **其他的 body 問題沒有 `details`**：JSON 語法錯誤、最上層不是物件或陣列，都是 `400 VALIDATION_ERROR`、沒有 `details.reason`。不要用 `details.reason` 判斷「所有」body 錯誤；沒有 `details` 時只看 `code` 與 HTTP status。
- 一般的欄位驗證失敗也是 `400 VALIDATION_ERROR`：body 欄位的錯誤帶 `details.field`，查詢參數的錯誤帶 `details.parameter`（第 4 節）；其他 400 不一定有 `details`。

### 3.8 入口直接回的錯誤與兩種 429

Aegis 的服務前面還有入口（ingress，代理）。有些錯誤是入口直接回的，**請求不會到 Aegis 的服務**，所以它們：

- **不一定是 JSON**（可能是純文字或 HTML），不是第 4 節的 `{ "success": false, … }` 格式；
- **沒有 `X-Request-Id`**，也沒有 `Cache-Control: no-store`；
- 有沒有 `Retry-After` 不一定。

已知的入口回應：

| status | 情況 | 回的是誰 |
|---|---|---|
| 413 | body 超過 16 MB | 入口。body 在 1 MB（條款上傳 15 MB）與 16 MB 之間，是 Aegis 的服務回 `413 PAYLOAD_TOO_LARGE`（JSON） |
| 429 | 依**來源位址**的限流 | 入口 |
| 400 | request target 含 `#` | 入口（3.6） |
| 404 | 路徑前綴不是 `/healthz` 或 `/v1/` | 入口，純文字（3.6） |

另外，Aegis 換版或維護時，**Aegis 的服務**會在認證之前、對所有需要認證的 API（含 `/v1/me`、請求進度等查詢）回：

| status | 情況 | 格式 |
|---|---|---|
| 503 | `MAINTENANCE`（Open API 維護中） | 第 4 節的 JSON，`retryable: true`，帶 `Retry-After`（秒，目前是 60）與 `X-Request-Id`。請求沒有被處理，也不佔用 referenceId：照 `Retry-After` 等，之後用新的 timestamp、nonce 重新簽章，保留**同一個** referenceId 重送 |

body 的格式與大小檢查在維護模式之前，所以維護期間格式不對或太大的請求仍可能先收到 400、413。`/healthz` 不受維護模式影響，照服務是否就緒回應（就緒 200，還沒就緒 `503 NOT_READY`）。上表是 Aegis 的服務在運作中、打開維護模式時的回應；服務本身停止或重啟的那段時間，可能改由入口回 502、503 或連線失敗（不是 JSON、沒有 `X-Request-Id`），沒有拿到回應時照第 6 節處理：用同一個 referenceId 重送或先查 `GET /v1/requests/{referenceId}`。

Aegis 內部環境實測的格式（2026-11-27；ag-stg 的入口相同，上線時再確認）：

| status | `Content-Type` | body | `X-Request-Id` | `Retry-After` |
|---|---|---|---|---|
| 413（body 超過 16 MB） | 沒有 | 純文字 `Request Entity Too Large` | 沒有 | 沒有 |
| 429（來源位址限流） | 沒有 | 純文字 `Too Many Requests` | 沒有 | `1`（秒），另有非標準的 `X-Retry-In`（例如 `26.6ms`），請以 `Retry-After` 為準 |

> 這是 Aegis 內部環境入口的實測結果（ag-stg 使用同一套入口）。正式環境的入口不同，格式可能不一樣，請照樣以「先看 status、body 不一定是 JSON、有 `Retry-After` 才照它等」處理，不要依賴上表的文字內容。

兩種 429 要分開看：

| | 應用程式的 429 | 入口的 429 |
|---|---|---|
| 依據 | 每個**憑證**每分鐘的請求數（預設 120，依環境設定） | 來源**位址**的請求速率 |
| body | JSON：`{ "success": false, "data": { "code": "RATE_LIMITED", "retryable": true, … } }` | 純文字（內部環境實測 `Too Many Requests`） |
| `Retry-After` | 一定有（秒） | 內部環境實測有（`1`）；其他環境不保證 |
| `X-Request-Id` | 有 | 沒有 |

兩種都是「稍後再試」。3.3 的範例已經這樣處理：先保留 HTTP status、容許 body 不是 JSON，有 `Retry-After` 就照它等，沒有就退避。同一個來源位址上若有多個程式共用，請共同控制整體速率。

### 3.9 回應標頭與回報問題

Aegis 的服務回的**所有**回應（成功與錯誤，包含 404、413 與 body 格式錯誤）都帶：

- `Cache-Control: no-store`：已認證的回應不可被瀏覽器或代理保存；
- `X-Request-Id`：這次請求在 Aegis 的 log 裡的編號。**回報問題時請附上**（入口直接回的錯誤沒有，請改附時間、來源 IP 與請求的路徑）。

## 4. 回應格式

```json
{ "success": true, "data": { } }
{ "success": true, "data": { "items": [ ], "nextCursor": "eyJ…" } }
{ "success": false, "data": { "code": "CMTAT_TARGET_NOT_ALLOWLISTED", "message": "target is not allowlisted", "referenceId": "dq-demo-note-mint-0001", "retryable": false } }
```

- **`retryable`**：`true` 表示可以用**同一個** `referenceId` 稍後重試；`false` 表示不要原樣重試（修正後用新的 referenceId，或聯絡 Aegis）。
- `data.details` 是選用欄位（例如 400 的 `details.reason`，3.7），沒有也是正常的；`data.result` 只有 `409 DUPLICATE_REQUEST` 才有。
- 列表一律由新到舊、用 cursor 分頁：`limit` 1–100，省略時 50。下一頁把回應的 `nextCursor` 原樣放進 `cursor`；`nextCursor` 為 `null` 表示已是最後一頁。cursor 請當成不透明字串，不要自己組或解析。
- 各列表接受的查詢參數見第 9 節。不認得的參數、同一個參數給兩次、格式不對的值（含壞掉的 cursor）都回 `400 VALIDATION_ERROR`，`details.parameter` 指出是哪一個。
- body 的欄位驗證失敗回 `400 VALIDATION_ERROR`，`details.field` 指出第一個不符的欄位（例如 `countryOfCitizenship`）。400 不佔用 `referenceId`。
- Aegis 的服務回的每個回應都有 `X-Request-Id` 與 `Cache-Control: no-store`（3.9）；入口直接回的錯誤不是這個格式，見 3.8。
- CMTAT 的寫入金額和查詢餘額都使用代幣單位的十進位字串。寫入金額須大於 0，小數位數最多為部署時設定的 `decimals`，使用一般十進位寫法，換算後須在鏈上 `uint256` 範圍內。餘額等回應可以是 `"0"`。
- 例如 `decimals = 2` 時，請求的 `amount` 傳 `"1.23"`，查詢餘額也用同一單位。原始鏈上事件用最小單位 `123`。請用整數或十進位精確運算換算，避免用浮點數處理金額。
- `cmtatTokenId` 是十進位數字字串（例如 `"100000"`），跟合約上的 `tokenId`（ISIN 等）不同。

## 5. 寫入請求的狀態

```
PENDING_AEGIS_REVIEW ──► PROCESSING ──► COMPLETED
        │                    ├────────► FAILED
        │                    └────────► TIMEOUT
        └──────────────────────────────► REJECTED
```

| status | 意義 |
|---|---|
| `PENDING_AEGIS_REVIEW` | 等 Aegis 審核；`review.aegisStage` 顯示卡在哪一關（關卡推進時查詢結果會更新，但不會另外發 webhook） |
| `PROCESSING` | 已核准，簽章、上鏈、記帳中。CMTAT 操作要等冷錢包的帳也記好才會變 `COMPLETED` |
| `TIMEOUT` | Key Vault 任務逾時，`isFinal` 為 false。之後仍可能變成 `COMPLETED` 或 `FAILED` |
| `COMPLETED` | 完成，`result` 有結果；客戶申請完成代表可以開始建錢包 |
| `REJECTED`、`FAILED` | 被拒、失敗 |

- 最終狀態只有 `COMPLETED`、`REJECTED`、`FAILED`，彼此互斥。狀態只會往前推進：一筆請求變成 `COMPLETED` 之後不會再變回 `TIMEOUT` 或其他狀態。
- **收到 `TIMEOUT` 不要自動用新的 referenceId 重送同一筆業務**（例如 mint），交易仍可能完成；請持續查詢或聯絡 Aegis。

RequestView（`202`、查詢、webhook 共用）：

```json
{
  "referenceId": "dq-demo-note-mint-0001",
  "requestId": "8d1f0a8e-…",
  "clientId": "3c1e…",
  "clientExternalId": "issuer-C001",
  "operationType": "CMTAT_CALL",
  "cmtatAction": "BATCH_MINT",
  "status": "PENDING_AEGIS_REVIEW",
  "isFinal": false,
  "createdAt": "2026-11-22T08:00:00.000Z",
  "updatedAt": "2026-11-22T08:00:00.000Z",
  "review": { "aegisStage": "SUPERVISOR" },
  "rejection": null,
  "failure": null,
  "result": null
}
```

| operationType | `result` |
|---|---|
| `WALLET_CREATE` | `{ "type": "WALLET_CREATE", "walletId": "…", "address": "0x…" }` |
| `WALLET_UPDATE` | `{ "type": "WALLET_UPDATE", "walletId": "…" }` |
| `WHITELISTED_WALLET_CREATE` | `{ "type": "WHITELISTED_WALLET_CREATE", "whitelistedWalletId": "…" }` |
| `CRYPTO_DEPOSIT`（入金申報，§7.7） | `{ "type": "CRYPTO_DEPOSIT", "depositId": "…" }` |
| `CMTAT_DEPLOY` | `{ "type": "CMTAT_DEPLOY", "cmtatTokenId": "100000", "contractAddress": "0x…", "txHash": "0x…" }` |
| `CMTAT_CALL`、`CRYPTO_WITHDRAWAL` | `{ "type": "…", "txHash": "0x…" }`（`txHash` 偶爾暫時為 null，可再查詢） |

客戶申請回 ClientRequestView：

```json
{ "referenceId": "dq-investor-0001", "clientRequestId": "…", "kind": "INVESTOR", "externalId": "investor-0001",
  "status": "PENDING_AEGIS_REVIEW", "isFinal": false, "createdAt": "…", "updatedAt": "…", "rejection": null, "result": null }
```

完成後 `status: "COMPLETED"`、`result: { "clientId": "…" }`；被拒時 `status: "REJECTED"`、`rejection: { "reason": "…" }`。

### 5.1 廣播延遲與鏈上結果

Step 5 聯測期間，請用原 `referenceId` 或 `operationId` 查詢進度。`TIMEOUT` 表示 Key Vault 任務逾時。CMTAT 部署與合約操作須在鏈上成功且完成冷錢包帳務與資料更新後才回 `COMPLETED`。鏈上執行失敗回 `FAILED`。Step 5 之後才安排「實際廣播滿 30 分鐘仍未入塊」的內部告警與入塊解除通知。

**規劃中**。預計從 operation 查詢 `delayed`／`delayedSince`，並補充鏈上區塊資訊（`blockNumber`、`blockHash`、`finalized`）及最終失敗原因碼。欄位格式和提供時間仍待確認。串接先依第 5 節的 RequestView，延遲開啟與解除的通知規劃見第 10.5 節。

### 5.2 查詢與 webhook

- `GET /v1/requests/{referenceId}`、`GET /v1/operations/{operationId}` 與 webhook 回同一份 RequestView，跟著審核與執行更新。202 之後立刻查就有狀態。
- `review.aegisStage` 推進（例如 Supervisor 核准後進到 `AUTH_WALLET`）時，查詢結果會更新，但 `status` 沒變，所以不另發 webhook。
- 完成的結果一律看 `result`（例如建錢包的 `result.walletId`、`result.address`），不要自己推算 id。

## 6. referenceId 與重送

- 會建立審核單或申請的 POST 都要帶 `referenceId`（上傳條款不用）。
- **整個 DigiQuick 內唯一**，1–64 字元，英數字、`-`、`_`，建議綁業務單號。客戶申請與各種操作共用同一個範圍。
- 同一個 `referenceId` 只會建立一次。「內容相同」看 HTTP method、路徑（含 `clientId`、`walletId` 等，不含 query）與 body（不含 `referenceId`）。body 的欄位順序與 JSON 的空白不影響判斷；值以送出的原樣比較，例如名稱前後多了空白也算不同。

| 情況 | 回應 |
|---|---|
| 已受理（202）、內容相同 | `409 DUPLICATE_REQUEST`，`data.result` 是**目前的**完整回應（`{ "success": true, "data": … }`，與 `GET /v1/requests/{referenceId}` 相同），不是第一次的 202 |
| 第一次回了 422、內容相同 | `409 DUPLICATE_REQUEST`，`data.result` 是當時的 422 錯誤 body；`GET /v1/requests/{referenceId}` 也回同一個 422 |
| 還在處理 | `409 REQUEST_IN_PROGRESS`（retryable），稍後用同一個 referenceId 重送；`GET /v1/requests/{referenceId}` 同樣回這個 409 |
| 內容不同（含同一個 body 送到另一個路徑，或拿客戶申請用過的 referenceId 去建錢包） | `409 REFERENCE_ID_CONFLICT` |
| 結果不明（極少見） | `409 REQUEST_STATE_UNKNOWN`。Aegis 會收到告警並處理，**這段期間不要換 referenceId 重送**。處理完會是下列其中一種，且每筆請求只會有一個最終狀態：(1) 連結到實際的審核單，之後照常查詢（審核單若因技術問題卡住，Aegis 會拒絕它，你們會收到 `REJECTED` 且 `rejection.code = TECHNICAL_RETRY`）；(2) 標記失敗（`status = FAILED`、`failure.code = REQUEST_ABANDONED`，也會送 webhook）。**只有** `rejection.code = TECHNICAL_RETRY` 或 `failure.code = REQUEST_ABANDONED` 時，才用**新的** referenceId 重送；一般的審核拒絕（`rejection.code` 為 null）不要自動重送 |

- **不佔用** referenceId，修正後可以用同一個重送：`400`；路徑上的客戶、錢包或入金不存在、不屬於你們的 `404`；`409 REQUEST_IN_PROGRESS`、`409 WALLET_LOCKED_BY_PENDING_UPDATE`；`503 MAINTENANCE`（§3.8）；`retryable` 為 true 的 `502` 與 `500`（入金申報偶發的 `500 INTERNAL_ERROR` 帶 `retryable: true` 時，表示沒有寫入任何東西）。
- **佔用** referenceId：`422`（`retryable` 為 false）。修正後用新的 referenceId。
- `502` 看 `retryable`：`true` 的（例如 KYT 沒有評分或服務錯誤、讀鏈、估 gas 時的網路問題）可以用同一個 referenceId 重試，其中 `KYT_UNAVAILABLE` 請至少隔 5 分鐘（第 11 節）；`false` 的 `KV_UNAVAILABLE` 表示結果可能不明，請先查詢，查到 `REQUEST_STATE_UNKNOWN` 時照上表處理。
- 一個 referenceId 一旦結果不明，就**不會再被重新使用**；即使 Aegis 標記失敗，同一個 referenceId 重送也只會拿到那份失敗結果（`409 DUPLICATE_REQUEST`）。

## 7. 完整流程

### 7.1 錢包規劃

| 誰名下 | 錢包 | 用途 | 需要 CFX |
|---|---|---|---|
| 發行方 | admin | 部署、指派角色、改合約資訊 | 要 |
| 發行方 | maker | 發行、銷毀、burn and mint | 要 |
| 發行方 | 發行持有（選用） | 收還沒分配的代幣 | — |
| 投資人 | 託管錢包 | 持有代幣 | 提領時要 |
| Aegis | custodian 營運錢包（Aegis 建立，每個發行方、每條鏈一個） | allowlist、暫停及凍結等管控操作 | Aegis 負責 |

DQ 用同一個發行方的建錢包端點建立 admin、maker 兩個不同錢包；需要持有未分配的代幣時，再建發行持有錢包。各筆建單完成後保存 `result.walletId`，以發行方的錢包查詢取得地址。**不用建 custodian 錢包**：發行方核准後請通知 Aegis 替它建 custodian 營運錢包，建好後 `GET /v1/clients/{issuerId}` 的 `cmtatCustodianWallets` 會列出那條鏈的地址（§14.2）。

測試 CFX 由 Aegis 人工補入。DQ 提供 admin、maker 與要提領的投資人託管地址，雙方在首次送單前確認餘額與補幣窗口。每筆 gas 由實際簽名錢包支付；白名單申請由 custodian 營運錢包簽署，gas 由 Aegis 付。

**入金要由 DQ 申報才會入帳。** 這些客戶只透過 API 操作，沒有能登入冷錢包申報入金的使用者。從外部轉進錢包的 CFX 或代幣（包括 Aegis 補的測試 CFX）鏈上到帳後，冷錢包會送 `DEPOSIT_DETECTED`，DQ 代客戶申報、Aegis 審核後才入帳，`confirmedAmount` 才會增加（§7.7）。冷錢包自己執行的 CMTAT 發行、銷毀等操作照常記帳，不需要申報。

### 7.2 準備

```
① POST /v1/client-requests（kind=ISSUER）              申請發行方，Aegis 核准後 webhook 帶回 clientId
② POST /v1/client-requests（kind=INVESTOR）× N         每位投資人
③ POST /v1/clients/{issuerId}/wallets                    分別建立 admin、maker，視需要另建發行持有錢包
   （請 Aegis 替發行方建 custodian 營運錢包；GET /v1/clients/{issuerId} 的 cmtatCustodianWallets 有這條鏈之後才部署，見 ⑧ 前的檢查）
④ POST /v1/clients/{investorId}/wallets                 投資人託管錢包
⑤ POST /v1/clients/{investorId}/whitelisted-wallets     要提領或持有在外部地址時：登記投資人自己的地址
⑥ POST /v1/clients/{investorId}/wallets/{walletId}/whitelisted-wallets  加進託管錢包的提領白名單
```

每個 `clientId` 只對應一個業務角色（`kind`）。`clientType` 決定要填公司資料或個人資料。以下三種申請都送到 `POST /v1/client-requests`。

**公司發行方**（可省略 `clientType`，預設為 `COMPANY`）

```json
{ "referenceId": "dq-issuer-C001", "externalId": "issuer-C001", "kind": "ISSUER", "clientType": "COMPANY",
  "companyName": "Example Issuer Ltd", "incorporationNo": "12345678", "contactEmail": "ops@example.com" }
```

**個人投資人**（可省略 `clientType`，預設為 `INDIVIDUAL`）

```json
{ "referenceId": "dq-investor-0001", "externalId": "investor-0001", "kind": "INVESTOR", "clientType": "INDIVIDUAL",
  "firstName": "Tai Man", "lastName": "Chan", "birthday": "1985-03-12", "countryOfCitizenship": "HK" }
```

**機構投資人**（必須明傳 `clientType: "COMPANY"`）

```json
{ "referenceId": "dq-investor-org-0001", "externalId": "investor-org-0001",
  "kind": "INVESTOR", "clientType": "COMPANY",
  "companyName": "Example Investment Ltd", "incorporationNo": "87654321", "contactEmail": "ops@example.org" }
```

機構客戶以投資人身分持有代幣，只有 `ISSUER` 可以發起部署與發行。v0.6 的發行方與個人投資人範例仍可原樣送出。每種組合請只填對應的欄位，類型不符、缺少必填欄位或混填公司及個人資料時回 `400 VALIDATION_ERROR`。

申請端點只收上述建戶欄位。實際審核要收哪些文件、如何收件，之後另行定義。

**申請欄位規則**（不符時回 `400 VALIDATION_ERROR`，`details.field` 指出第一個不符的欄位，不佔用 `referenceId`）

| 欄位 | 規則 |
|---|---|
| `referenceId` | 1–64 字元，英數字、`-`、`_` |
| `externalId` | 1–100 字元，英數字、`_`、`.`、`-` |
| `kind` | `ISSUER` 或 `INVESTOR` |
| `clientType` | `COMPANY` 或 `INDIVIDUAL`，或省略；不可傳 `null`。`ISSUER` 只能是 `COMPANY` |
| `companyName`、`incorporationNo`、`firstName`、`lastName` | 字串，去掉前後空白後 1–200 個字元，不可含 NUL 或不完整的 Unicode 字元 |
| `contactEmail` | e-mail 格式，去掉前後空白後最多 254 字元 |
| `birthday` | `yyyy-MM-dd`，存在的日期，介於 1900-01-01 與今天（UTC）之間；前後不可有空白 |
| `countryOfCitizenship` | **已分配的 ISO 3166-1 alpha-2 代碼，兩碼大寫**，例如 `HK`、`TW`、`SG`。**英國是 `GB`，不是 `UK`**。`hk`、`Hong Kong`、`HKG`、`344`、未分配的 `ZZ` 都回 400 |
| 其他欄位 | 不接受。另一種類型的欄位（例如公司申請帶了 `firstName`）也一樣 |

Aegis 存的是去掉前後空白之後的值；冪等比對用的是你們送出的原樣（第 6 節）。

**審核與結果**

- 申請送出回 `202`，`status` 為 `PENDING_AEGIS_REVIEW`。`GET /v1/client-requests/{referenceId}` 會跟著審核更新：核准後為 `COMPLETED`，`result.clientId` 就是之後路徑用的 `clientId`；被拒為 `REJECTED`，`rejection.reason` 是 Aegis 填的原因。
- 人工核准模式要等 Aegis 審核。自動核准模式通常 1 分鐘內完成；暫時失敗時會隔 1 分鐘、5 分鐘、30 分鐘、2 小時重試，連續 5 次失敗改由 Aegis 人工處理。等待期間狀態都是 `PENDING_AEGIS_REVIEW`。
- 核准模式以申請送出當下的設定為準，Aegis 之後改設定不影響已送出的申請。
- **Aegis 停用你們的 partner 期間，所有請求回 `401`。** 停用前送出、還在等自動核准的申請，以及送出時剛好碰上停用的申請，**一律改由 Aegis 人工核准**，partner 重新啟用後也不會自動核准；只有重新啟用之後送出的申請才照自動核准。這些申請的狀態仍是 `PENDING_AEGIS_REVIEW`，只是要等人工。（Aegis 換版時改用維護模式的話，回的是 `503 MAINTENANCE`（§3.8）；已送出的自動核准申請保留原本的模式、暫停處理，維護結束後繼續，不用重新申請。）
- `externalId` 在 DigiQuick 內須唯一，涵蓋三種申請。已有審核中或已核准的申請使用的 `externalId`，再申請回 `422 CLIENT_EXTERNAL_ID_EXISTS`（佔用該次的 `referenceId`）。申請被拒後，可沿用原 `externalId`，另用新的 `referenceId` 重新申請。
- 核准後的客戶會出現在 `GET /v1/clients`；`GET /v1/requests?clientId=` 也會連同這筆申請一起列出。

```json
{ "referenceId": "dq-c001-wallet-maker", "name": "Demo Note maker", "network": "CONFLUX_TESTNET", "usage": "Demo Note mint and burn" }
```

```json
{ "referenceId": "dq-investor-0002-wl-01", "name": "Self-custody", "network": "CONFLUX_TESTNET", "address": "<投資人自己的測試網地址>" }
```

- ⑤ 只能登記投資人**自己的**地址，會做 KYT。正式環境 Conflux 的 KYT 接上前，⑤ 和提領會回 `422 KYT_NOT_AVAILABLE_FOR_NETWORK`。ag-stg 不要求 KYT；KYT 查詢暫時失敗時回 `502 KYT_UNAVAILABLE`，至少隔 5 分鐘再用同一個 `referenceId` 重送（第 11 節）。

**錢包相關的欄位規則**（不符時回 `400 VALIDATION_ERROR`，帶 `details.field`）

| 請求 | 欄位 |
|---|---|
| ③④ 建錢包 | `referenceId`、`name`、`network`、`usage` 必填。`name`、`usage` 去掉前後空白後 1–200 個字元；`network` 只收 `CONFLUX_MAINNET`、`CONFLUX_TESTNET`、`ETHEREUM_SEPOLIA`，其他值是 400；`whitelistedWalletIds` 可省略，0–20 個不重複的 id。其他欄位（含 `policyId`）不接受 |
| ⑤ 登記外部地址 | `referenceId`、`name`、`network`、`address` 必填；`address` 是 `0x` 加 40 個十六進位字元。`owner`、證明文件都不是欄位，帶了回 400 |
| ⑥ 加入提領白名單 | `referenceId`、`whitelistedWalletIds`（1–20 個不重複的 id） |

- ⑥ 路徑上的錢包不屬於該客戶時回 `404`，不佔用 `referenceId`。
- 要加入的 id 不存在、屬於其他客戶或在其他網路時回 `422 WHITELISTED_WALLET_INVALID`（`details.whitelistedWalletIds` 列出有問題的 id）；建錢包時帶的 `whitelistedWalletIds` 也一樣。全部都已經在白名單內時回 `422 WALLET_UNCHANGED`。
- 同一個錢包還有一筆白名單修改在審核中時回 `409 WALLET_LOCKED_BY_PENDING_UPDATE`（retryable，不佔用 `referenceId`）。等前一筆審核完成後，用同一個 `referenceId` 重送；兩筆要加入的地址都會保留。

### 7.3 發行（發行方客戶底下）

以下使用示範代幣說明新部署流程。部署時請填實際產品資料，並以部署完成後回傳的 `cmtatTokenId` 繼續串接。

```
⑦ POST /v1/clients/{issuerId}/cmtat/terms-documents        條款 PDF（解碼後 10,000,000 bytes 以內，回 201）
⑧ POST /v1/clients/{issuerId}/cmtat/deployments
⑨ POST …/cmtat/tokens/{cmtatTokenId}/calls  GRANT_ROLE × 6  （409 REQUEST_IN_PROGRESS 用同一個 referenceId 重送；422 CMTAT_ROLE_OPERATION_IN_PROGRESS 等前一筆結束後用新的 referenceId，見 7.6）
⑩ GET  …/cmtat/tokens/{cmtatTokenId}                         確認角色都已在鏈上生效
⑪ POST …/calls  BATCH_SET_ALLOWLIST（申請）                   投資人託管錢包、投資人自己的外部地址，以及有使用的發行持有錢包。Aegis 核准後由 custodian 營運錢包簽署
⑫ POST …/calls  BATCH_MINT                                   直接發到投資人託管錢包
```

**每一步要等前一步完成再送**（收到 `202` 只代表受理，Aegis 可能還沒審核）。太早送出時，下一步會因為條件還不成立回 422，而這種 422 會佔用該次的 `referenceId`，之後要換新的 `referenceId`：

| 下一步 | 要先確認 |
|---|---|
| ⑨ 指派角色 | ⑧ 部署 `COMPLETED`，並取得 `cmtatTokenId`；custodian 組另外要 `cmtatCustodianWallets` 已有這條鏈 |
| ⑪ 申請 allowlist | ⑨ 六筆都 `COMPLETED`，⑩ 的 `roles` 都是 `onChainGranted: true` |
| ⑫ 發行、7.4 的提領 | ⑪ `COMPLETED`（對象已在 allowlist） |

**⑦ 上傳條款**：PDF 以 base64 放在 JSON 內（所以這個端點的 body 上限是 15 MB，其他端點 1 MB，見 3.7）；不用 `referenceId`。

```json
{ "fileName": "demo-note-terms.pdf", "contentBase64": "<PDF 的 base64>", "isPublic": true }
```

`contentBase64` 要是標準 base64（含 padding），解碼後必須是 PDF（開頭為 `%PDF`），大小不超過 10,000,000 bytes；`fileName` 去掉前後空白後 1–200 字元；`isPublic` 是布林；不收其他欄位，以上不符都是 `400`。回 `201`：

```json
{ "termsDocumentId": "aa71fe2c-…", "fileName": "demo-note-terms.pdf",
  "documentHash": "0xcd67…", "fileSize": 626, "isPublic": true,
  "uri": "https://<環境的前台網域>/terms/aa71fe2c-…", "createdAt": "2026-12-11T02:19:15.455Z" }
```

- `termsDocumentId` 用在 ⑧；`uri` 與 `documentHash` 就是部署時寫上鏈的值。
- **上傳不冪等**：重送會另存一份、拿到另一個 ID，請用最後拿到的 ID 部署。儲存暫時失敗回 `502 FILE_STORAGE_UNAVAILABLE`（retryable）。
- `GET /v1/clients/{issuerId}/cmtat/terms-documents/{id}` 查回同樣內容。只有發行方能上傳與查詢；別的發行方的文件、不存在的 ID 回 `404`。

**⑧ 部署 CMTAT v3.0.0 Allowlist**

**每次部署前先確認兩件事，任一不成立就暫停部署、聯絡 Aegis**：(1) `/v1/me` 的 `cmtatDeployRoleModels` 中，代幣要上的那條鏈是 `CUSTODIAN_HELD`；(2) 發行方的 `cmtatCustodianWallets` 已列出那條鏈的營運錢包。分工模式在部署時就決定、之後改不了，不是 `CUSTODIAN_HELD` 時部署出來的代幣無法再改成正式託管。部署完成後，先查代幣本身的 `roleModel` 確認是 `CUSTODIAN_HELD`，再做 ⑨。

先完成 ⑦，取得發行方上傳的條款 PDF 文件 ID，再送出以下九個欄位。範例中的 `<…>` 請換成實際值。

```json
{
  "referenceId": "dq-demo-note-deploy-001",
  "walletId": "<發行方 admin 錢包 ID>",
  "name": "Demo Tokenised Note",
  "symbol": "DEMONOTE",
  "decimals": 0,
  "tokenId": "DEMO-NOTE-001",
  "termsName": "Demo Note Terms",
  "termsDocumentId": "<條款上傳後取得的文件 ID>",
  "information": "<要公開上鏈的產品說明>"
}
```

`decimals` 可填 0–18 的整數，部署後固定。本範例使用 `0`，發行 100 單位時，API 的 `amount` 填字串 `"100"`。其他精度的換算見第 4 節。部署請求狀態為 `COMPLETED` 後，取 `result.cmtatTokenId` 作為 ⑨ 的路徑參數；`result` 另有 `contractAddress` 與部署的 `txHash`：

```json
{ "type": "CMTAT_DEPLOY", "cmtatTokenId": "100015",
  "contractAddress": "0xd2DA0C7A0B10D2b5547C060970eCaaeCcD3C1C4a", "txHash": "0xe054…" }
```

**部署的欄位與錯誤**

- `name` 1–100、`symbol` 1–20、`tokenId` 1–100、`termsName` 1–200 字元（去掉前後空白）；`walletId`、`termsDocumentId` 是 uuid；`information` 必帶，0–500 字元；不收其他欄位。不符回 `400`。
- `walletId` 不是這個發行方的錢包或不存在：`404`，**不佔用** `referenceId`。
- 以下 `422` 會佔用 `referenceId`：`ACTION_NOT_ALLOWED`（只在正式託管模式：發行方不符合綁 custodian 營運錢包的資格，請聯絡 Aegis，§14.1）、`WALLET_LOCKED`、`TERMS_DOCUMENT_NOT_FOUND`（文件 ID 不存在或屬於別的發行方）、`SYMBOL_ALREADY_EXISTS`、`NETWORK_NOT_SUPPORTED`、`INSUFFICIENT_GAS_FEE`（admin 錢包帳上的 CFX 不足以付估計的 gas）、`FEE_ESTIMATE_REJECTED`（模擬執行會失敗）。
- 估 gas 時 RPC 沒有回應：`502 FEE_ESTIMATE_UNAVAILABLE`（retryable、不佔用），稍後用同一個 `referenceId` 重送。

**⑨ 指派六個角色**

admin 簽署六筆 `GRANT_ROLE`，每筆使用自己的 `referenceId`。送出前先用 ⑩ 的查詢看代幣的 `roleModel`，角色分組與 `walletId` 照下表：

| `roleModel` | maker 組 | custodian 組 | `walletId` |
|---|---|---|---|
| `ISSUER_CUSTODIAN_TEST`（Aegis 內部 Dev 的聯測模式，DQ 不會遇到） | `MINTER`、`BURNER` | `ALLOWLIST`、`PAUSER`、`ENFORCER`、`ERC20ENFORCER` | 六個角色都必填 |
| `ISSUER_HELD` | `MINTER`、`BURNER`、`ALLOWLIST` | `PAUSER`、`ENFORCER`、`ERC20ENFORCER` | 六個角色都必填（`ALLOWLIST` 給 maker 錢包） |
| `CUSTODIAN_HELD`（§14） | `MINTER`、`BURNER` | `ALLOWLIST`、`PAUSER`、`ENFORCER`、`ERC20ENFORCER` | maker 組必填；custodian 組**不要帶這個欄位**（帶 `null` 也會回 400） |

以下以 `CUSTODIAN_HELD` 為例（ag-stg 與正式環境的新代幣都是這個模式）。

| 接受授權的錢包 | `role`（每筆選一個） | `walletId` |
|---|---|---|
| 發行方的 maker | `MINTER`、`BURNER` | 必填，maker 錢包 ID |
| Aegis 的 custodian 營運錢包 | `ALLOWLIST`、`PAUSER`、`ENFORCER`、`ERC20ENFORCER` | **不帶**；系統指向這個發行方、與代幣同鏈的 current 營運錢包 |

- `CUSTODIAN_HELD` 的 custodian 組帶了 `walletId`、maker 組沒帶，都回 `400 VALIDATION_ERROR`（`details.field = "walletId"`）。custodian 組的 GRANT 收到 `422 CMTAT_CUSTODIAN_WALLET_NOT_READY` 時（該鏈沒有 current 營運錢包，或發行方資格不符），請聯絡 Aegis 確認，排除後用新的 referenceId 重送。
- `ISSUER_CUSTODIAN_TEST`、`ISSUER_HELD` 的六個角色，`GRANT_ROLE` 與 `REVOKE_ROLE` 都要帶 `walletId`，漏填回 `400 VALIDATION_ERROR`。`walletId` 必須是錢包的 UUID：填成鏈上地址回 `400 VALIDATION_ERROR`（修正後可沿用原 referenceId）；格式正確但不是本發行方、同鏈的錢包（例如投資人的錢包）回 `422 CMTAT_INVALID_TARGET`（修正後用新的 referenceId）。maker 與 custodian 各自獨立：同一個錢包不能同時持有 maker 組與 custodian 組的角色（`422 CMTAT_VALIDATION_FAILED`，`details.reason` 說明原因）。
- 撤銷 maker 組時，從代幣的 `roles[]` 取得目前持有者的 `walletId` 再送；撤銷 `CUSTODIAN_HELD` 的 custodian 組時**省略** `walletId`（`roles[]` 裡它是 `null`，不要照抄），由系統指向目前的持有者。更換角色錢包須等舊授權撤銷完成後再授予新錢包。要帶 `walletId` 的撤銷，在目標錢包通過對象檢查、同一角色也沒有進行中的操作之後，若角色還沒指派或指定的錢包不是目前的持有者，回 `422 CMTAT_VALIDATION_FAILED`（`details.reason = ROLE_NOT_ASSIGNED_TO_WALLET`）；`CUSTODIAN_HELD` 的 custodian 組（不帶 `walletId`）沒有持有者時回 `422 CMTAT_STATE_UNCHANGED`（§14.6）。缺少 `ALLOWLIST` 授權時，白名單申請回 `422 CMTAT_ROLE_NOT_ASSIGNED`。

例如將發行權限授予 maker：

```json
{
  "referenceId": "dq-demo-note-grant-minter-001",
  "action": "GRANT_ROLE",
  "role": "MINTER",
  "walletId": "<發行方 maker 錢包 ID>"
}
```

將白名單角色授予 Aegis 的 custodian 營運錢包（不帶 `walletId`），其他三個管控角色各用新的 `referenceId` 送出。

```json
{
  "referenceId": "dq-demo-note-grant-allowlist-001",
  "action": "GRANT_ROLE",
  "role": "ALLOWLIST"
}
```

`⑪` 用 `/calls` 申請加入 allowlist。`202` 表示受理，Aegis 核准後由代幣目前持有 `ALLOWLIST` 的 custodian 營運錢包簽署、gas 由 Aegis 付。等查詢或 webhook 顯示 `COMPLETED` 再發行。建單時營運錢包的 CFX 不足會回 `422 CMTAT_CUSTODIAN_GAS_INSUFFICIENT` 或 `422 INSUFFICIENT_GAS_FEE`，請聯絡 Aegis，排除後用新的 `referenceId` 重送（§14.4）。已收到 `202` 的單以原 ID 查結果，避免重複送單。移出時將 `allowlistStatus` 填為 `false`。

```json
{
  "referenceId": "dq-demo-note-allowlist-01",
  "action": "BATCH_SET_ALLOWLIST",
  "allowlistStatus": true,
  "targets": [
    { "walletId": "<投資人 0001 託管錢包>" },
    { "walletId": "<投資人 0002 託管錢包>" },
    { "whitelistedWalletId": "<投資人 0002 自己的外部地址（⑤ 建立的）>" }
  ]
}
```

`⑫`

```json
{
  "referenceId": "dq-demo-note-mint-01",
  "action": "BATCH_MINT",
  "targets": [
    { "walletId": "<投資人 0001 託管錢包>", "amount": "1000000" },
    { "walletId": "<投資人 0002 託管錢包>", "amount": "500000" }
  ]
}
```

### 7.4 存續

| 需求 | 做法 |
|---|---|
| 從發行持有錢包分配給投資人、投資人之間轉讓、換錢包 | 發行方 `BURN_AND_MINT` |
| 投資人提領到自己的地址 | 地址先完成 ⑤⑥，並經發行方申請、由 Aegis 加進 allowlist（⑪），再 `POST /v1/clients/{investorId}/withdrawals` |
| 修改合約資訊 | `SET_TERMS`、`SET_INFORMATION`、`SET_NAME`、`SET_SYMBOL`、`SET_TOKEN_ID` |

例如 0001 轉讓 100 單位給 0002。請在 §7.3 的發行完成後送出並等 `COMPLETED`。

```json
{ "referenceId": "dq-demo-note-transfer-01", "action": "BURN_AND_MINT",
  "from": { "walletId": "<投資人 0001 託管錢包>" }, "burnAmount": "100",
  "to": { "walletId": "<投資人 0002 託管錢包>" }, "mintAmount": "100" }
```

投資人 0002 接著從自己的 client 提領，`cmtatTokenId` 填部署結果。

```json
{
  "referenceId": "dq-investor-0002-withdraw-01",
  "walletId": "<投資人 0002 託管錢包>",
  "whitelistedWalletId": "<投資人 0002 自己的外部地址>",
  "cmtatTokenId": "<本次部署完成後取得的 cmtatTokenId>",
  "amount": "200000",
  "description": "Withdraw to self-custody"
}
```

**提領的規則**（`WITHDRAWAL_WRITE`；發行方與投資人客戶都能用，只提領 CMTAT 代幣）

- 欄位：`referenceId`、`walletId`、`whitelistedWalletId`（uuid）、`cmtatTokenId`（十進位字串）、`amount`（正數字串，小數位數不超過代幣的 `decimals`）、`description`（必帶，0–200 字元）。不收其他欄位，不符回 `400`。
- 以下都是 `404`、**不佔用** `referenceId`：錢包不屬於路徑客戶；外部地址不屬於路徑客戶或不是客戶自己的（SELF）；代幣不是這位客戶可以持有的（投資人只能提領同一個 partner、仍連結中的發行方的代幣）；錢包、外部地址、代幣不在同一條鏈。
- 之後依序檢查，以下都佔用 `referenceId`：

| 順序 | 情況 | 回應 |
|---|---|---|
| 0 | 網路要求 KYT 但還沒接上 KYT | `422 KYT_NOT_AVAILABLE_FOR_NETWORK` |
| 1 | 錢包被鎖 | `422 WALLET_LOCKED` |
| 2 | 錢包帳上的可用數量不足（含錢包還沒有這個代幣） | `422 INSUFFICIENT_BALANCE` |
| 3 | 外部地址不在這個錢包的提領白名單 | `422 DESTINATION_NOT_IN_WALLET_WHITELIST` |
| 4 | 合約不允許這筆轉移（外部地址不在 allowlist、地址被凍結、合約暫停、部分凍結） | `422 CMTAT_TRANSFER_NOT_ALLOWED`；讀不到鏈時 `502 CHAIN_READ_FAILED`（retryable、不佔用） |
| 5 | 估 gas | 模擬執行會失敗 `422 FEE_ESTIMATE_REJECTED`；RPC 沒有回應 `502 FEE_ESTIMATE_UNAVAILABLE`（retryable、不佔用） |
| 6 | KYT（要求 KYT 的網路才查外部地址） | `422 KYT_FAILED`、`502 KYT_UNAVAILABLE` |
| 7 | 錢包的 CFX 不夠付 gas（估 gas 時節點就拒絕也一樣） | `422 INSUFFICIENT_GAS_FEE` |

- gas 由投資人的託管錢包付；ag-stg 由 Aegis 先補測試 CFX。完成時 `result = { "type": "CRYPTO_WITHDRAWAL", "txHash": "0x…" }`。
- **同一個錢包請等前一筆提領有結果再送下一筆**。受理時是用當下的可用數量檢查，兩筆同時送出可能都受理，合計超過時後上鏈的那筆會失敗並付掉 gas（§7.6）。

### 7.5 到期

- 贖回：`BURN` 或 `BATCH_BURN`，對象可以是投資人託管錢包，也可以是投資人自己的外部地址。
- 暫停、停用由 Aegis 在後台操作。

**Step 5 驗收範例**　沿用上述發行、轉讓與提領數量，等提領完成後，由發行方送下列 `/calls` 贖回剩餘部位。

```json
{ "referenceId": "dq-demo-note-redeem-01", "action": "BATCH_BURN", "targets": [
  { "walletId": "<投資人 0001 託管錢包>", "amount": "999900" },
  { "walletId": "<投資人 0002 託管錢包>", "amount": "300100" },
  { "whitelistedWalletId": "<投資人 0002 自己的外部地址>", "amount": "200000" }
] }
```

以原 `referenceId` 核對查詢與 webhook 都是 `COMPLETED`，再查代幣的 `onChain.totalSupply` 與上述持有人餘額，這組範例贖回後都應為零。另以一筆測試網上實際執行失敗的交易核對查詢與 webhook，兩者都應回 `FAILED`，失敗的代幣異動不計入餘額。

### 7.6 同時送出時可能的結果

冷錢包不會在審核期間預先保留要銷毀的代幣，所以同一個錢包的代幣異動同時送出時：

| 情況 | 受理 | 上鏈結果 | 代幣與 gas |
|---|---|---|---|
| 同時兩筆銷毀 | 兩筆都可能受理 | 兩筆合計超過餘額時，後上鏈的那筆失敗（`FAILED`）；合計足夠時，其他執行條件（gas、凍結、allowlist、審核結果等）都成立的話兩筆都可以成功 | 失敗那筆的代幣不變；gas 依實際上鏈的交易由 maker 錢包支付 |
| 先銷毀、再提領 | 都可能受理 | 合計超過餘額時，後上鏈的那筆失敗；足夠時，其他執行條件成立的話都可以成功 | 提領失敗時，提領鎖住的數量會解除；提領的 gas 由投資人錢包付 |
| 先提領、再銷毀 | 提領會先鎖住數量；銷毀受理時檢查剩餘可用量 | 剩餘不足 → 銷毀受理時就被擋；剩餘足夠 → 其他執行條件成立的話兩筆都可以成功 | — |
| 同一個錢包同時兩筆提領（不同 referenceId） | 兩筆都可能受理（受理時各自用當下的可用數量檢查） | 合計超過餘額時，後上鏈的那筆失敗（`FAILED`） | 失敗那筆的鎖定解除，它的 gas 由投資人錢包付 |
| 受理後、送出前就失敗 | — | 沒有上鏈 | 鎖住的數量解除，不扣 gas |

建議同一個錢包的代幣異動等前一筆有結果再送下一筆；大量對象用 `BATCH_*`（每筆最多 20 個）。

- 同一檔代幣的角色指派（GRANT_ROLE／REVOKE_ROLE）建單時一次只處理一筆：前一筆還在送出（還沒拿到 `202`）時，下一筆回 `409 REQUEST_IN_PROGRESS`，**不佔用** `referenceId`，稍後用同一個 `referenceId` 重送。
- 同一個角色已經有一筆還沒結束的指派（審核中、處理中、已上鏈但角色還沒寫回）時，回 `422 CMTAT_ROLE_OPERATION_IN_PROGRESS`，**會佔用** `referenceId`；等前一筆有最終結果後，用新的 `referenceId` 重送。不同角色的指派可以同時排隊。
  - 指派在審核期間逾時、還沒簽章的（`TIMEOUT`），視同失敗，不再佔用這個角色。
  - Aegis 正在處理簽章失敗的指派（查詢仍是 `PROCESSING`），在 Aegis 重試成功或確認沒有上鏈之前，這個角色都算佔用中；這段期間如有需要請聯絡 Aegis。
- 同一管控錢包的白名單申請依序上鏈。大量對象可合併成 `BATCH_SET_ALLOWLIST`。

### 7.7 入金（API 客戶的託管錢包）

```
鏈上到帳 → 冷錢包偵測 → webhook DEPOSIT_DETECTED（status = PENDING_DECLARATION）
  → DQ 申報 POST /v1/clients/{clientId}/deposit-declarations → 202（CRYPTO_DEPOSIT，PENDING_AEGIS_REVIEW）
  → Aegis Supervisor 審核 → OPERATION_STATUS_CHANGED：COMPLETED（入帳）或 REJECTED
```

**查詢**：`GET /v1/clients/{clientId}/deposits?status=&walletId=&limit=&cursor=`、`GET …/deposits/{depositId}`（`READ`），由新到舊。

```json
{
  "depositId": "14",
  "clientId": "…", "walletId": "…", "network": "CONFLUX_TESTNET",
  "assetTypeId": "281", "symbol": "CFX", "decimals": 18, "cmtatTokenId": null,
  "amount": "1000",
  "fromAddress": "0x1207…",
  "txHash": "0x95b1…",
  "status": "PENDING_DECLARATION",
  "declarationOperationId": null,
  "detectedAt": "2026-12-04T02:18:00.046Z"
}
```

| status | 意義 |
|---|---|
| `PENDING_DECLARATION` | 等 DQ 申報 |
| `UNDER_REVIEW` | 已申報，Aegis 審核中 |
| `COMPLETED` | 已入帳 |
| `REJECTED` | Aegis 拒絕；可以用新的 referenceId 再申報 |
| `QUARANTINED` | Aegis 以來源地址有問題拒絕：錢包被鎖，不能再申報，請聯絡 Aegis |

- `depositId` 是十進位數字字串；`amount` 是代幣單位（第 4 節）。`declarationOperationId` 是最近一次申報的 `requestId`。
- 同一個客戶自己的託管錢包之間互轉，會自動入帳，不需要申報，也不送 `DEPOSIT_DETECTED`；列表看得到（`COMPLETED`）。

**申報**（`WALLET_WRITE`）：

```json
POST /v1/clients/{clientId}/deposit-declarations
{ "referenceId": "dq-deposit-0001", "depositId": "14", "whitelistedWalletId": "…（選填）" }
```

- 回 202 RequestView（`operationType = CRYPTO_DEPOSIT`），之後照第 5 節追蹤；完成時 `result = { "type": "CRYPTO_DEPOSIT", "depositId": "14" }`。
- `whitelistedWalletId` 選填：轉入的是客戶自己登記過的外部地址（SELF、在入金錢包的提領白名單裡、地址與網路都跟 `fromAddress` 相同）時帶上；Aegis 補的 gas、faucet 等不屬於客戶的來源**不要帶**，Aegis 會依偵測到的來源地址判斷。
- Aegis 補給發行方錢包的測試 CFX 也用同一個方式申報。

| 情況 | 回應 |
|---|---|
| 入金不屬於路徑客戶、不存在 | `404 NOT_FOUND`（不佔用 referenceId） |
| 入金不在 `PENDING_DECLARATION`／`REJECTED`（審核中、已入帳、`QUARANTINED`） | `422 DEPOSIT_NOT_DECLARABLE`，`details.status` 是目前的入金狀態 |
| 入金錢包被鎖 | `422 WALLET_LOCKED` |
| 帶了 `whitelistedWalletId` 但不符 | `422 WHITELISTED_WALLET_INVALID`，`details.reason`：`NOT_FOUND`、`NOT_SELF`、`NOT_IN_WALLET_WHITELIST`、`ADDRESS_MISMATCH`、`NETWORK_MISMATCH` |
| KYT（要求 KYT 的網路才查 `fromAddress`） | `422 KYT_FAILED`、`422 KYT_NOT_AVAILABLE_FOR_NETWORK`、`502 KYT_UNAVAILABLE` |
| 同一筆入金同時送兩次申報 | 一筆 202，另一筆 `422 DEPOSIT_NOT_DECLARABLE`（`details.status = UNDER_REVIEW`） |

同時有多個問題時，依上表由上到下回第一個。表內的 `422` 佔用 referenceId；`404` 不佔用；`502 KYT_UNAVAILABLE` 也不佔用，請至少隔 5 分鐘再用同一個 referenceId 重送（第 6 節）。

## 8. 合約操作（`POST /v1/clients/{issuerId}/cmtat/tokens/{cmtatTokenId}/calls`）

`SET_ALLOWLIST` 和 `BATCH_SET_ALLOWLIST` 沿用此路由提出申請，結果走既有 `OPERATION_STATUS_CHANGED`，也可用原 `referenceId` 查詢。

| action | 欄位 | 簽名錢包 |
|---|---|---|
| `SET_ALLOWLIST`（申請） | `target`、`allowlistStatus` | 代幣目前持有 `ALLOWLIST` 的錢包：`CUSTODIAN_HELD` 是 Aegis 的 custodian 營運錢包（gas 由 Aegis 付）；既有的 `ISSUER_HELD` 代幣是 maker |
| `BATCH_SET_ALLOWLIST`（申請） | `targets`（1–20）、`allowlistStatus` | 同上 |
| `MINT` | `target`、`amount` | maker |
| `BATCH_MINT` | `targets`（1–20，每筆含 `amount`） | maker |
| `BURN` | `target`、`amount` | maker |
| `BATCH_BURN` | `targets`（1–20，每筆含 `amount`） | maker |
| `BURN_AND_MINT` | `from`、`burnAmount`、`to`、`mintAmount` | maker |
| `GRANT_ROLE`、`REVOKE_ROLE` | `role` 必填；`walletId` 依代幣的 `roleModel`（§7.3 ⑨ 的表）：`CUSTODIAN_HELD` 的 custodian 組不帶，其他都必填 | admin |
| `SET_NAME`、`SET_SYMBOL`、`SET_TOKEN_ID`、`SET_INFORMATION` | `value` | admin |
| `SET_TERMS` | `termsName`、`termsDocumentId` | admin |

對象（`target`、`from`、`to`、`targets[]`）二選一：

| 寫法 | 可以是 |
|---|---|
| `{ "walletId": "…" }` | 發行方自己的託管錢包；已連結投資人的託管錢包 |
| `{ "whitelistedWalletId": "…" }` | 發行方自己登記的外部地址；已連結投資人登記的**自己的**外部地址 |

**欄位規則**（不符回 `400 VALIDATION_ERROR`，`details.field` 指出欄位，例如 `targets[2].amount`）

- `action` 只收上表 14 個。每個 action 只收表內的欄位，而且都必填（例外：`CUSTODIAN_HELD` 代幣 custodian 組的 `GRANT_ROLE`／`REVOKE_ROLE` 不可帶 `walletId`）；`targets` 1–20 個，`BATCH_MINT`、`BATCH_BURN` 每筆要帶 `amount`，`BATCH_SET_ALLOWLIST` 不可帶。
- 金額是正數字串，小數位數不超過代幣的 `decimals`，換成最小單位後不超過 uint256 上限。
- `SET_NAME`、`SET_SYMBOL`、`SET_TOKEN_ID`、`SET_INFORMATION` 的 `value` 是字串，不可含 NUL 或不完整的 Unicode 字元；長度上限（100、20、100、500）由合約檢查，超過回 `422 CMTAT_VALIDATION_FAILED`。
- 暫停、凍結等後台專用的 action 只看 `referenceId`、`action`，回 `422 ACTION_NOT_ALLOWED`（佔用 referenceId）。

**檢查順序**

1. 代幣不是路徑發行方的（或 `cmtatTokenId` 格式不對）：`404`，不佔用 referenceId。
2. 欄位規則：`400`。
3. 狀態與對象檢查（角色、allowlist、凍結、餘額、對象是否允許等），讀鏈：`422`（佔用 referenceId）；讀不到鏈時 `502 CHAIN_READ_FAILED`（retryable、不佔用）。這一步在估 gas 之前，所以合約不允許的操作會拿到明確的錯誤碼，不會只看到 `FEE_ESTIMATE_REJECTED`。
4. 估 gas：`422 FEE_ESTIMATE_REJECTED`、`502 FEE_ESTIMATE_UNAVAILABLE`、`422 INSUFFICIENT_GAS_FEE`。
5. 建單：`202`。正式託管模式的白名單申請在這一步可能回 `422 CMTAT_CUSTODIAN_GAS_INSUFFICIENT`（§14.4）。

- `CMTAT_VALIDATION_FAILED`、`CMTAT_STATE_UNCHANGED`、`CMTAT_INVALID_TARGET`、`CMTAT_TRANSFER_NOT_ALLOWED` 帶 `details.reason`（例如 `ROLE_ALREADY_ASSIGNED`、`TARGET_FROZEN`），請記錄下來以便跟 Aegis 對照。
- 鏈上執行失敗時 `failure` 是 `{ "code": "EXECUTION_FAILED", "message": "Transaction failed." }`；`message` 只有固定文字，不含節點回的原因。

## 9. 查詢

| API | 用途 |
|---|---|
| `GET /v1/me` | 憑證、可用網路、哪些網路要求 KYT、每條鏈新部署的代幣分工模式、webhook 設定（回應見下） |
| `GET /v1/clients?kind=&externalId=&limit=&cursor=`、`/v1/clients/{clientId}` | 已連結的客戶。列表也包含被 Aegis 停用的連結（`linkState: "DISABLED"`），停用後列表仍看得到它（`linkState: "DISABLED"`），`GET /v1/clients/{clientId}` 本身與所有子路徑都回 `404`；已受理的請求照常處理，仍可用 `GET /v1/requests/{referenceId}`、`GET /v1/client-requests/{referenceId}`、`GET /v1/operations/{operationId}` 追蹤，webhook 照常送；這個客戶之後的新入金不再發入金偵測通知，也不能再當發行方合約操作的對象。**停用不能恢復，`externalId` 也不會釋放**。如需重新連結，請先聯絡 Aegis，再用新的 `externalId` 與 `referenceId` 送客戶申請；核准後是**全新的 `clientId`**，原客戶的錢包、資產與代幣不會移轉。`name`：公司是公司名稱，個人是 `firstName lastName`；`createdAt` 是連結建立的時間。`cmtatCustodianWallets` 列出 Aegis 替這個發行方、每條鏈設為 current 的 custodian 營運錢包，沒有就是 `[]`；部署前與 custodian 組授權前要確認（§14.2） |
| `GET /v1/client-requests/{referenceId}` | 客戶申請進度 |
| `GET /v1/clients/{clientId}/wallets?limit=&cursor=`、`…/{walletId}` | 錢包、提領白名單、資產。只列建立完成的錢包。`confirmedAmount`、`lockedAmount` 是冷錢包帳上的數量。**`onChainAmount` 只有單筆查詢（`…/{walletId}`）會讀鏈**：錢包持有的每一種資產（CFX 與各種代幣，含別的發行方的 CMTAT）都讀，讀不到或超過 10 秒的資產為 `null`，其他欄位照常回；列表一律為 `null` |
| `GET /v1/clients/{clientId}/whitelisted-wallets?limit=&cursor=`、`…/{id}` | 該客戶登記的自己的外部地址 |
| `GET /v1/clients/{issuerId}/cmtat/terms-documents/{id}` | 條款 |
| `GET /v1/clients/{issuerId}/cmtat/tokens?limit=&cursor=` | 發行方的代幣，依 ID 由新到舊。**列表不讀鏈**：`onChain` 與 `roles[].onChainGranted` 為 null。`roleModel` 照常回（見下方「代幣的分工模式」） |
| `GET …/cmtat/tokens/{cmtatTokenId}` | 單一代幣，讀鏈：`onChain`（總供應量、暫停、停用、allowlist 開關）與每個已指派角色的 `onChainGranted`；讀不到的部分為 null，不回錯誤。`roles[]` 中已指派的 maker 組回 `walletKind: "ISSUER_WALLET"`、實際 `walletId` 和 `address`；`CUSTODIAN_HELD` 的 custodian 組回 `walletKind: "CUSTODIAN_WALLET"`、`walletId: null`、營運錢包的 `address`（§14.5）。用 `role` 區分用途，用 `onChainGranted` 確認鏈上授權。未指派時 `walletKind`、`walletId`、`address` 都是 null。`terms.termsDocumentId` 是上鏈條款對應的文件 ID（不是本系統的條款頁時為 null）。`roleModel` 見下方「代幣的分工模式」 |
| `GET …/cmtat/tokens/{cmtatTokenId}/holders?type=&walletIds=&limit=&cursor=` | 持有人的 allowlist、凍結、餘額，見下方 |
| `GET /v1/clients/{clientId}/deposits?status=&walletId=&limit=&cursor=`、`…/{depositId}` | 偵測到的入金與申報狀態（§7.7） |
| `GET /v1/requests/{referenceId}`、`GET /v1/requests?status=&operationType=&clientId=&createdAfter=&createdBefore=&limit=&cursor=` | 請求進度（§5.2）。列表只列已受理（202）的請求，不含被 Aegis 標記失敗的請求（請用 referenceId 查）；`operationType` 只篩操作類請求；`createdAfter`、`createdBefore` 要帶時區（`Z` 或 `+08:00`），都不含邊界 |
| `GET /v1/operations/{operationId}` | 查詢你們有權查看的 operation，包含 Aegis 對你們代幣做的操作 |

**持有人查詢**

| `type` | 列出 |
|---|---|
| `ISSUER_CUSTODY` | 發行方帳上持有這個代幣的託管錢包 |
| `ISSUER_EXTERNAL` | 發行方登記的外部地址 |
| `INVESTOR_CUSTODY` | 同一個 partner、仍連結中的投資人帳上持有這個代幣的託管錢包 |
| `INVESTOR_EXTERNAL` | 上述投資人登記的**自己的**外部地址 |

- `type` 必填；只列代幣那條鏈上的；依建立時間由新到舊。`limit` 1–25（預設 25）。
- **託管類型只列帳上持有這個代幣的錢包**。要看還沒持有的錢包（例如確認發行前是否已在 allowlist），帶 `walletIds`（逗號分隔、1–25 個不重複的 ID，依 `type` 是錢包 ID 或外部地址 ID），指定的錢包不論是否持有都會回。
- 每筆：`{ holder, holderClientId, holderName, address, isAllowlisted, isFrozen, balance, frozenTokens, availableBalance, confirmedAmount }`；`holder` 是 `{ walletId }` 或 `{ whitelistedWalletId }`；`confirmedAmount` 是託管錢包帳上的數量，外部地址為 null。
- 每頁要讀鏈（每個持有人約 4 次）：整頁 10 秒內讀不完回 `502 CHAIN_READ_FAILED`（retryable），請不要同時大量翻頁。未知或重複的查詢參數回 `400`。
- Aegis 正評估提供同一 finalized 區塊的持有人快照，包含快照區塊資訊和跨頁一致性，待介面確認後更新。

**代幣的分工模式（`roleModel`）**

部署時由系統決定並記在代幣上，之後不變，呼叫端不能指定。

| `roleModel` | 什麼時候 | custodian 組的角色與持有者 | GRANT／REVOKE 的 `walletId` |
|---|---|---|---|
| `ISSUER_CUSTODIAN_TEST` | Aegis 內部 Dev 的聯測模式（DQ 不會遇到） | `ALLOWLIST`、`PAUSER`、`ENFORCER`、`ERC20ENFORCER`：發行方的錢包 | 六個角色都帶 |
| `CUSTODIAN_HELD` | 該環境開放正式託管模式之後的新部署（聯測模式優先） | `ALLOWLIST`、`PAUSER`、`ENFORCER`、`ERC20ENFORCER`：Aegis 的 custodian 營運錢包 | maker 組帶，custodian 組**不帶**（§14.3） |
| `ISSUER_HELD` | 之前部署的代幣（例如 USDSN27），或「不是聯測模式、也沒開正式託管模式」時的新部署 | `PAUSER`、`ENFORCER`、`ERC20ENFORCER`：發行方的錢包（`ALLOWLIST` 屬於 maker 組，跟 `MINTER`、`BURNER` 同一個錢包） | 六個角色都帶 |

角色分組的完整對照見 §7.3 ⑨ 的表。

- 部署**前**：看 `/v1/me` 的 `cmtatDeployRoleModels`，代幣要上的那條鏈必須是 `CUSTODIAN_HELD`，並確認 `GET /v1/clients/{issuerId}` 的 `cmtatCustodianWallets` 有這條鏈（§14.2）；任一不成立就暫停部署、聯絡 Aegis（§7.3 ⑧）。
- 部署**後**、授權前：看代幣的 `roleModel`，以代幣上記的為準（Aegis 在兩者之間改設定時，`/v1/me` 只反映之後的新部署）。

`cmtatTokenId` 是十進位數字字串（目前最大 2147483647）。格式不對或超出範圍：路徑參數回 `404`，body 欄位回 `400`。

`GET /v1/me` 回應（`READ`）：

```json
{
  "success": true,
  "data": {
    "partnerId": "…",
    "partnerName": "DigiQuick",
    "credential": {
      "apiKey": "ak_…",
      "name": "dq-ag-stg-example",
      "scopes": ["READ", "CLIENT_WRITE", "WALLET_WRITE", "CMTAT_WRITE", "WITHDRAWAL_WRITE", "WEBHOOK_MANAGE"],
      "expiresAt": "2027-11-26T00:00:00.000Z"
    },
    "networks": ["CONFLUX_MAINNET", "CONFLUX_TESTNET", "ETHEREUM_SEPOLIA"],
    "kytRequiredNetworks": [],
    "cmtatDeployRoleModels": [
      { "network": "CONFLUX_MAINNET", "roleModel": "CUSTODIAN_HELD" },
      { "network": "CONFLUX_TESTNET", "roleModel": "CUSTODIAN_HELD" },
      { "network": "ETHEREUM_SEPOLIA", "roleModel": "CUSTODIAN_HELD" }
    ],
    "webhook": { "url": "https://dq.example/aegis-webhook", "enabled": true }
  }
}
```

- `credential`：目前這組憑證（不含私鑰、公鑰）；`scopes` 依第 3.4 節的順序列出。
- `networks`：API 支援的網路；各環境實際使用哪一條鏈見第 13 節。
- `CONFLUX_MAINNET` 對應 Conflux eSpace 主網（chain ID `1030`）。比較同一網路的 `0x` 十六進位地址或 hash 時，可先統一轉成小寫。簽章與 webhook 驗簽使用原始資料。
- `kytRequiredNetworks`：要求 KYT 的網路。該環境啟用嚴格 KYT 政策時等於 `networks`，否則為空陣列（ag-stg 預期為空陣列）。列在這裡的網路，登記外部地址與提領都會做 KYT；網路尚未接上 KYT 時回 `422 KYT_NOT_AVAILABLE_FOR_NETWORK`（第 11 節）。
- `cmtatDeployRoleModels`：這個環境**現在**經 Open API 新部署的代幣會用哪個分工模式，每條鏈一列（範例是 ag-stg 的預期值：每條鏈都是 `CUSTODIAN_HELD`）。只是部署前的參考，已部署的代幣以它自己的 `roleModel` 為準；發行方不符合正式託管模式時，部署仍回 `422 ACTION_NOT_ALLOWED`（§14.1），不會反映在這裡。
- `webhook`：沒有設定時為 `null`；webhook secret 不會回傳。

## 10. Webhook

### 10.1 語意

跟 Stripe 等服務的慣例相同：
- **至少送一次**：同一則可能重複送達，用 `X-Aegis-Callback-Id` 去重。
- **送達可能亂序**：冷錢包產生通知的順序是對的（同一筆請求的狀態只會往前推進，`seq` 遞增），但派送是併發的、有重試和重送，**晚的通知可能比早的先到**（例如先收到 `COMPLETED`、後收到 `PROCESSING`）。接收端請對每筆請求記錄已處理的 `seq`，**只有收到的 `seq` 比較大時才更新**。
- 中間狀態可能被跳過；**最終狀態一定會產生通知**。
- 送不到時會在 1 分鐘、5 分鐘、15 分鐘、1 小時、6 小時後重試，共 6 次，之後標為 `FAILED`，可以用 10.4 補查與重送。冷錢包無法保證你們的系統一定收到，請以查詢 API 為準做對帳。
- Aegis 對你們代幣的暫停、凍結、強制轉移、停用也會通知（`referenceId` 為 `null`），也可以用 `GET /v1/operations/{operationId}` 查詢。
- **Aegis 啟用你們的 webhook 之前就產生的通知，啟用後會一併送出**（例如憑證交付後先送的申請）。狀態為 `SKIPPED` 的歷史通知不會派送、也不能要求重送（列表預設不列）；憑證核發後產生的通知照常派送。

### 10.2 內容

`POST {webhook URL}`，header：`Content-Type: application/json`、`X-Aegis-Callback-Id`、`X-Aegis-Signature`（webhook secret 對 body 原文做 HMAC-SHA256，hex）。

```json
{ "callbackId": "…", "seq": "10234", "eventType": "OPERATION_STATUS_CHANGED", "occurredAt": "…", "request": { "…": "RequestView" } }
{ "callbackId": "…", "seq": "10235", "eventType": "CLIENT_REQUEST_STATUS_CHANGED", "occurredAt": "…", "clientRequest": { "…": "ClientRequestView" } }
{ "callbackId": "…", "seq": "10236", "eventType": "DEPOSIT_DETECTED", "occurredAt": "…", "deposit": { "…": "DepositView（§7.7）" } }
```

- `callbackId` 與 header 的 `X-Aegis-Callback-Id` 相同；`seq` 是十進位字串（請用 BigInt 比較）；`occurredAt` 是冷錢包產生這則通知的時間。
- `OPERATION_STATUS_CHANGED`、`CLIENT_REQUEST_STATUS_CHANGED`：每個 `status` 只通知一次，同一筆請求的 `seq` 隨狀態推進遞增。
- `DEPOSIT_DETECTED`：每筆入金只送一次，內容是偵測當下的快照（`status = PENDING_DECLARATION`）；之後的變化看申報的 `OPERATION_STATUS_CHANGED` 或入金查詢。客戶與你們的連結被停用時不送。
- 重試與重送的 body 逐位元組相同，簽章也相同。

### 10.3 接收端

```ts
import crypto from 'crypto'
import express from 'express'

const WEBHOOK_SECRET = process.env.AEGIS_VAULT_WEBHOOK_SECRET!
const app = express()

// 由你們實作：在「同一個 DB transaction」內完成下面兩件事後 commit
//   1. INSERT callbackId（唯一鍵）；已存在 → 視為重複送達，直接結束
//   2. 依 requestId（或 clientRequestId）找到業務單；只有 BigInt(event.seq) > 已記錄的 seq 才更新狀態與 seq
declare function persistAegisEvent(callbackId: string, event: any): Promise<void>

app.post('/aegis-vault/webhook', express.raw({ type: 'application/json' }), async (req, res) => {
  const expected = crypto.createHmac('sha256', WEBHOOK_SECRET).update(req.body).digest('hex')
  const received = req.header('X-Aegis-Signature') ?? ''
  if (expected.length !== received.length || !crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(received))) {
    return res.status(401).end()
  }
  const callbackId = req.header('X-Aegis-Callback-Id') ?? ''
  const event = JSON.parse(req.body.toString('utf8'))
  try {
    await persistAegisEvent(callbackId, event) // commit 成功才回 2xx
    res.status(200).end()
  } catch (err) {
    res.status(500).end() // 冷錢包會依退避重送
  }
})
```

- 用原始 body 驗簽；回 2xx 算成功；10 秒內要回應。

### 10.4 補查與重送（`WEBHOOK_MANAGE`）

| API | 用途 |
|---|---|
| `GET /v1/webhook-deliveries?status=&limit=&cursor=` | 通知紀錄，依 `seq` 由新到舊。`status`：`PENDING`、`DELIVERED`、`FAILED`、`SKIPPED`；不帶時不列 `SKIPPED` |
| `POST /v1/webhook-deliveries/{callbackId}/redeliver` | 重送（沒有 body、不需要 referenceId） |

每筆紀錄：`{ callbackId, seq, eventType, status, attempts, lastHttpStatus, nextAttemptAt（PENDING 才有）, createdAt, deliveredAt, redeliveries, event }`，`event` 就是當初送出的 body，可以直接拿來補處理。

- 重送：回 202 與該筆的最新狀態；這則改回 `PENDING`、立刻送、重新走完整的退避，`callbackId` 與 body 不變。
- 同一則 60 秒內再要求：`429 RATE_LIMITED`（依 `Retry-After`）；正在派送中：`409 REQUEST_IN_PROGRESS`（retryable）；`SKIPPED` 的：`422 WEBHOOK_DELIVERY_SKIPPED`；不是你們的或不存在：`404`。

### 10.5 鏈上告警（規劃中）

30 分鐘未入塊的內部告警、DQ 的延遲資訊與獨立告警 webhook 排在 Step 5 之後。DVP 的付款流程、截止時間及推播需求留到後續確認。

涉及 DQ 代幣且無對應指令的角色操作、相關網路的 finality 停滯或 RPC 全部無法使用，正評估用獨立告警事件通知。事件類型、欄位、去重、補查和 reorg 更正方式仍待確認。接收端先依第 10.2 節的既有事件型別串接。

## 11. 錯誤碼

| HTTP | code | retryable | 建議 |
|---|---|---|---|
| 400 | `VALIDATION_ERROR` | false | 修正參數；body 欄位看 `details.field`、查詢參數看 `details.parameter`（第 4 節）；請求內容的限制與 `details.reason` 見 3.7 |
| 401／403／404／429 | 見 3.5（partner 被停用時也是 401） | 429 為 true | 429 依 `Retry-After` 等待；入口的 429 與其他入口錯誤見 3.8 |
| 409 | `DUPLICATE_REQUEST`、`REFERENCE_ID_CONFLICT`、`REQUEST_STATE_UNKNOWN` | false | 見第 6 節 |
| 409 | `REQUEST_IN_PROGRESS`、`WALLET_LOCKED_BY_PENDING_UPDATE` | true | 稍後用同一個 referenceId 重送 |
| 413 | `PAYLOAD_TOO_LARGE` | false | body 超過上限（一般 1 MB、條款上傳 15 MB）；超過 16 MB 由入口直接回 413，不一定是 JSON（3.8） |
| 422 | `ACTION_NOT_ALLOWED` | false | 合約操作：這個 action 請 Aegis 在後台操作。部署：正式託管模式下發行方不符合資格（§14.1），請聯絡 Aegis |
| 422 | `NETWORK_NOT_SUPPORTED`、`KYT_NOT_AVAILABLE_FOR_NETWORK` | false | 看 `/v1/me`（`network` 不是 API 支援的值時是 400） |
| 422 | `KYT_FAILED` | false | 確認地址 |
| 422 | `CLIENT_EXTERNAL_ID_EXISTS` | false | externalId 已被審核中或已核准的申請使用（§7.2） |
| 422 | `MASTER_KEY_NOT_PROVISIONED` | false | 環境還沒準備好，聯絡 Aegis |
| 422 | `WHITELISTED_WALLET_INVALID`、`WALLET_UNCHANGED`、`DESTINATION_NOT_IN_WALLET_WHITELIST` | false | 確認外部地址與提領白名單 |
| 422 | `REQUESTER_NOT_ELIGIBLE`、`EXCEEDS_DAILY_LIMIT`、`WALLET_LOCKED` | false | 聯絡 Aegis |
| 422 | `DEPOSIT_NOT_DECLARABLE` | false | 入金不在可申報的狀態，`details.status` 是目前狀態（§7.7） |
| 422 | `WEBHOOK_DELIVERY_SKIPPED` | false | 狀態為 `SKIPPED` 的歷史通知不能重送（§10.4） |
| 429 | `RATE_LIMITED`（webhook 重送） | true | 同一則 60 秒內只能重送一次，依 `Retry-After` |
| 422 | `INSUFFICIENT_GAS_FEE`、`INSUFFICIENT_BALANCE` | false | 補 CFX、確認餘額。`INSUFFICIENT_GAS_FEE` 看的是簽名錢包帳上的 CFX，估 gas 時節點回「餘額不足」也是這個碼。正式託管模式的白名單申請收到 `INSUFFICIENT_GAS_FEE` 時，簽名的是 Aegis 的營運錢包，請聯絡 Aegis（§14.4） |
| 422 | `CMTAT_TRANSFER_NOT_ALLOWED` | false | 確認 allowlist、凍結、暫停 |
| 422 | `CMTAT_ROLE_NOT_ASSIGNED`、`CMTAT_SIGNER_ROLE_MISSING`、`CMTAT_ROLE_OPERATION_IN_PROGRESS` | false | 角色相關 |
| 422 | `CMTAT_TARGET_NOT_ALLOWLISTED`、`CMTAT_INVALID_TARGET`、`CMTAT_STATE_UNCHANGED`、`CMTAT_VALIDATION_FAILED` | false | 對象與狀態 |
| 422 | `SYMBOL_ALREADY_EXISTS`、`TERMS_DOCUMENT_NOT_FOUND` | false | 部署（§7.3） |
| 422 | `CMTAT_CUSTODIAN_WALLET_NOT_READY`、`CMTAT_CUSTODIAN_GAS_INSUFFICIENT` | false | 只在正式託管模式（§14）：聯絡 Aegis，處理好後用新的 referenceId 重送。正式託管模式的白名單申請也可能回 `INSUFFICIENT_GAS_FEE`（估 gas 時節點就拒絕），一樣聯絡 Aegis（不是發行方錢包要補幣） |
| 422 | `FEE_ESTIMATE_REJECTED` | false | 模擬執行會失敗，同樣內容重送也會失敗；先查代幣與持有人狀態（暫停、凍結、allowlist、角色、餘額） |
| 502 | `KYT_UNAVAILABLE`（KYT 服務錯誤或沒有評分） | true | **至少隔 5 分鐘**再用同一個 referenceId 重送：同一個地址沒有評分的結果會保留 5 分鐘，太早重送仍是 502（服務本身故障的結果不保留） |
| 502 | `FEE_ESTIMATE_UNAVAILABLE`、`CHAIN_READ_FAILED`、`FILE_STORAGE_UNAVAILABLE` | true | 稍後用同一個 referenceId 重試（條款上傳沒有 referenceId，直接重送） |
| 502 | `KV_UNAVAILABLE` | false | 先查詢；結果不明時聯絡 Aegis |
| 503 | `MAINTENANCE` | true | Aegis 維護中、請求沒有被處理：照 `Retry-After` 等，再用同一個 referenceId 重送（3.8） |
| 500 | `INTERNAL_ERROR` | false | 先查詢；附 `X-Request-Id` 聯絡 Aegis |
| 500 | `INTERNAL_ERROR`（入金申報） | true | 沒有寫入任何東西，用同一個 referenceId 重送 |

- 入口直接回的錯誤（413、429、404、400，3.8）不在這張表內：沒有 `code`，也不一定是 JSON。
- `failure.code` `SIGNER_DISABLED` 不是 HTTP 錯誤，是請求失敗時的原因，只在正式託管模式出現（§14.6）。

## 12. API 一覽

| Method | Path | scope | 加入的階段 |
|---|---|---|---|
| GET | `/healthz` | 不驗簽（服務就緒時回 `200 { "success": true, "data": { "status": "ok" } }`，尚未就緒回 `503`；只用來確認連線） | Step 1 |
| GET | `/v1/me` | READ | Step 1 |
| GET | `/v1/clients`、`/v1/clients/{clientId}` | READ | Step 2 |
| POST | `/v1/client-requests` | CLIENT_WRITE | Step 2 |
| GET | `/v1/client-requests/{referenceId}` | READ | Step 2 |
| GET／POST | `/v1/clients/{clientId}/wallets`（GET 另有 `…/{walletId}`） | READ／WALLET_WRITE | Step 2 |
| POST | `/v1/clients/{clientId}/wallets/{walletId}/whitelisted-wallets` | WALLET_WRITE | Step 2 |
| GET／POST | `/v1/clients/{clientId}/whitelisted-wallets`（GET 另有 `…/{id}`） | READ／WALLET_WRITE | Step 2 |
| GET | `/v1/requests/{referenceId}`、`/v1/requests` | READ | Step 2（跟著審核更新：Step 3） |
| GET | `/v1/clients/{clientId}/deposits`、`…/{depositId}` | READ | Step 3 |
| POST | `/v1/clients/{clientId}/deposit-declarations` | WALLET_WRITE | Step 3 |
| POST／GET | `/v1/clients/{issuerId}/cmtat/terms-documents`（GET `…/{id}`） | CMTAT_WRITE／READ | Step 4（2026-12-16） |
| POST | `/v1/clients/{issuerId}/cmtat/deployments` | CMTAT_WRITE | Step 4（2026-12-16） |
| GET | `/v1/clients/{issuerId}/cmtat/tokens`、`…/{cmtatTokenId}`、`…/{cmtatTokenId}/holders` | READ | Step 4（2026-12-16） |
| POST | `/v1/clients/{issuerId}/cmtat/tokens/{cmtatTokenId}/calls` | CMTAT_WRITE | Step 4（2026-12-16） |
| POST | `/v1/clients/{clientId}/withdrawals` | WITHDRAWAL_WRITE | Step 4（2026-12-16） |
| GET | `/v1/operations/{operationId}` | READ | Step 3 |
| GET／POST | `/v1/webhook-deliveries`、`…/{callbackId}/redeliver` | WEBHOOK_MANAGE | Step 3 |

以上端點會隨 ag-stg 的 Open API 一起開放。

## 13. 環境

| 環境 | 網路 | base URL |
|---|---|---|
| ag-stg（DigiQuick 串接與驗收環境） | Conflux eSpace testnet | `https://open-api.vault-ag.stg.aegiscustody.com`。Open API 目前尚未部署，會隨這個環境的版本發布上線，開放時間由 Aegis 另行通知。**DQ 正式串接與開戶到贖回的全流程驗收改在這個環境**：它只在 Aegis 正式出版時換版，不受 Dev 日常開發影響。這個環境的交易簽章是批次處理；Aegis 會自動核准 DigiQuick 送來的單並處理批次簽章（§1.4），進度照第 5 節查詢或等 webhook |
| 正式 | Conflux eSpace 主網 | Conflux KYT 與營運驗收後另行提供；分工模式同樣是 `CUSTODIAN_HELD` |

- Aegis 內部的 Dev 環境用於日常開發，會頻繁換版，不提供 DQ 串接。

- 每個環境的憑證、webhook secret、客戶各自獨立。

## 14. 正式託管模式（營運錢包）

> **之後經 Open API 部署的代幣一律是 `CUSTODIAN_HELD`**（ag-stg 與正式環境）。本節是這個模式的細節，第 7 節的流程照本節進行。部署前可從 `/v1/me` 的 `cmtatDeployRoleModels` 確認，授權前以代幣的 `roleModel` 為準（§9）。

### 14.1 適用範圍

- 只適用 `roleModel` 是 `CUSTODIAN_HELD` 的代幣：Aegis 在該環境開放正式託管模式**之後**，經 Open API 新部署的代幣。部署時由系統決定並記在代幣上，呼叫端不能指定；之前部署的代幣（含 Dev 聯測代幣、USDSN27）維持原本的分工。部署前可從 `/v1/me` 的 `cmtatDeployRoleModels` 知道會是哪一種。
- 部署時，發行方要能綁 custodian 錢包（客戶沒有被移除、託管實體是 HK、Open API 的發行方連結是啟用中）；不符合時部署回 `422 ACTION_NOT_ALLOWED`（佔用 referenceId），請聯絡 Aegis。DQ 透過 API 申請的發行方都符合。發行方的連結已被 Aegis 停用時，跟其他 `/v1/clients/{clientId}/…` 端點一樣回 `404`（不佔用 referenceId）；只有在連結剛好於處理途中被停用時，才可能回上述的 422。
- 差別只在 custodian 組（`ALLOWLIST`、`PAUSER`、`ENFORCER`、`ERC20ENFORCER`）：持有者改成 **Aegis 名下的 custodian 營運錢包**，每個發行方、每條鏈一個，由 Aegis 在後台建立（DQ 不用、也不能建）。admin、maker、發行持有錢包照舊由 DQ 以發行方建立。

### 14.2 準備：確認 custodian 錢包

`GET /v1/clients/{issuerId}` 的 `cmtatCustodianWallets` 列出這個發行方每條鏈目前使用（current）的 custodian 錢包；新錢包要等 Aegis 切成 current 才會出現。例如：

```json
"cmtatCustodianWallets": [
  { "network": "CONFLUX_TESTNET", "address": "0x…" }
]
```

投資人客戶一律是 `[]`。部署前請先確認代幣要上的鏈已經有一筆；沒有時請聯絡 Aegis 建立（Aegis 內部要經過審核，完成後才會出現）。DQ 不用建 custodian 錢包，設定流程不要要求發行方有自己的 custodian 錢包。

### 14.3 角色

| 角色 | 持有者 | `GRANT_ROLE`／`REVOKE_ROLE` 的 `walletId` |
|---|---|---|
| `MINTER`、`BURNER` | 發行方的 maker | 必填（同第 7.3 節） |
| `ALLOWLIST`、`PAUSER`、`ENFORCER`、`ERC20ENFORCER` | Aegis custodian 錢包 | **不帶**。GRANT 由系統指向這個發行方、與代幣同鏈的 current custodian 錢包；REVOKE 指向目前的持有者 |

- custodian 組帶了 `walletId`、maker 組沒帶，都是 `400 VALIDATION_ERROR`（`details.field = "walletId"`）。
- GRANT custodian 組時，該鏈沒有 current custodian 錢包（未建立、建立中或已停用），或發行方資格不符：`422 CMTAT_CUSTODIAN_WALLET_NOT_READY`，佔用 referenceId。請聯絡 Aegis 確認，排除後用新的 referenceId 重送。
- 簽署者仍是 admin，四筆各用自己的 referenceId，跟第 7.3 節一樣等前一筆 `COMPLETED` 再送下一筆。

```json
{
  "referenceId": "dq-demo-note-grant-allowlist-001",
  "action": "GRANT_ROLE",
  "role": "ALLOWLIST"
}
```

### 14.4 白名單申請與 gas

- `SET_ALLOWLIST`／`BATCH_SET_ALLOWLIST` 的 body 不變（第 8 節）。Aegis 核准後由持有 `ALLOWLIST` 的 custodian 錢包簽署，**gas 由 Aegis 付**，不會動到發行方任何錢包的 CFX。
- 建單時 custodian 錢包的 CFX 不夠：`422 CMTAT_CUSTODIAN_GAS_INSUFFICIENT`（讀不到錢包餘額時也是這個），佔用 referenceId、沒有送出簽章；估 gas 時節點就回餘額不足的話，是 `422 INSUFFICIENT_GAS_FEE`。兩種都請聯絡 Aegis（不是發行方錢包要補幣），排除後用新的 referenceId 重送。
- 已收到 `202` 之後才發生的 gas 不足或簽章失敗，由 Aegis 在後台處理（重試或拒絕），照第 5 節的狀態查詢即可，不用重送，請持續用原 referenceId 查詢。被拒絕（`REJECTED`）後要重新申請，或因營運錢包停用而 `FAILED`、`failure.code = SIGNER_DISABLED`（§14.6，待 Aegis 通知輪替完成）時，才用新的 referenceId 重送。
- 暫停、凍結、強制轉移、停用合約等管控操作照舊由 Aegis 在後台執行（經 API 送回 `422 ACTION_NOT_ALLOWED`）。暫停、凍結依所需角色由 custodian 營運錢包簽署；強制轉移與停用合約由發行方的 admin 錢包簽署。

### 14.5 查詢

- 代幣的 `roleModel` 是 `CUSTODIAN_HELD`。
- `GET …/cmtat/tokens/{cmtatTokenId}` 的 `roles[]`：custodian 組的持有者回 `walletKind: "CUSTODIAN_WALLET"`、`walletId: null`（不是 DQ 可操作的錢包）、`address` 是該錢包地址；maker 組照舊是 `ISSUER_WALLET` 與實際的 `walletId`。用 `onChainGranted` 確認鏈上授權。
- 白名單申請的結果照第 5 節（`GET /v1/requests/{referenceId}` 或 webhook）。

### 14.6 換錢包與緊急停用

一個角色在鏈上同時只有一個持有者，所以換 custodian 錢包是**先撤再授**：

1. Aegis 通知要換錢包，並先建好新的錢包。
2. DQ 查同一發行方、同一條鏈的所有 `CUSTODIAN_HELD` 代幣，**只撤銷目前指派給舊錢包的角色**（`roles[]` 裡 `walletKind: "CUSTODIAN_WALLET"` 的；`REVOKE_ROLE` 不帶 `walletId`）。沒有指派的角色不要送（會回 `422 CMTAT_STATE_UNCHANGED`）。等撤銷都 `COMPLETED`、這些代幣沒有進行中的角色操作。
3. Aegis 把新錢包切成 current（Aegis 會先確認上一步都已結案），`cmtatCustodianWallets` 改列新地址。
4. DQ 確認新地址後，再送需要的 `GRANT_ROLE`（不帶 `walletId`，指向新錢包）。

輪替期間的錯誤（409 用原 referenceId 稍後重送；422 等條件恢復後用新的 referenceId）：

- 白名單申請：`ALLOWLIST` 還在舊錢包時照常受理；撤銷完成、還沒授權給新錢包時回 `422 CMTAT_ROLE_NOT_ASSIGNED`。
- `GRANT_ROLE`：請等 Aegis 通知、並查到 `cmtatCustodianWallets` 已是新地址，再送 custodian 組的 GRANT。舊地址還是 current 時送出的 GRANT 會指向舊錢包（並讓 Aegis 無法切換）。收到 `422 CMTAT_CUSTODIAN_WALLET_NOT_READY` 時，請聯絡 Aegis 確認發行方資格與該鏈的 current 錢包，排除後用新的 referenceId 重送。

剛好在 Aegis 切換 current 錢包的那一刻送出的 custodian 組 `GRANT_ROLE`，可能回 `409 REQUEST_IN_PROGRESS`（retryable、不佔用 referenceId）：稍後用同一個 referenceId 重送，系統會指向新的 current 錢包。

緊急停用（例如懷疑金鑰外洩）時：

- 審核中的申請由 Aegis 拒絕（`REJECTED`）。
- 已核准、但 Aegis 確認沒有簽章也沒有廣播的，標成 `FAILED`，`failure.code = "SIGNER_DISABLED"`。輪替完成後用新的 referenceId 重送。
- 同樣適用於「`GRANT_ROLE` 指向已停用的 custodian 錢包、已核准還沒送出」的單（簽名的是 admin）：標成 `FAILED`／`SIGNER_DISABLED`，換好錢包後用新的 referenceId 重送 GRANT。
- 已廣播的照鏈上結果。
- 停用期間新的白名單申請：角色還在已停用的錢包上時回 `422 CMTAT_SIGNER_ROLE_MISSING`，撤銷完成後回 `422 CMTAT_ROLE_NOT_ASSIGNED`。`REVOKE_ROLE` 仍可送，用來進行上面的輪替。

