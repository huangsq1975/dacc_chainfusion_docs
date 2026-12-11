# 冷錢包 Open API 串接指南（DigiQuick Dev 聯測）

- 版本 v0.13 聯測草稿，2026-12-08
- 適用環境為 Dev 的 Conflux eSpace testnet，對應 [SPEC v0.10](SPEC.md)（含 2026-12-08 補充 4）。

**交付節點**　Step 2、3 已上 Dev（Step 3：進度追蹤、webhook、API 客戶錢包的入金申報）。**Dev 的測試憑證已用 DQ 提供的公鑰建立**，Aegis 隨本版提供 API key 與 webhook secret（見第 2 節），可以從連線、簽章一路測到開戶、建錢包、入金申報、進度查詢及 webhook。Step 4 完成 CMTAT 功能測試。預計 2027 年 1 月 20–28 日完成 Step 5 的後台與部署驗收，屆時可依第 7 節從開戶跑到贖回。各步驟開放時間以 Dev 部署通知為準。

**本次串接要改的地方**　DQ 以發行方 client 建立一個專供管控操作的 custodian 測試錢包。六筆角色授權都要帶 `walletId`。DQ 送白名單申請，Aegis 審核後才由持有 `ALLOWLIST` 的測試錢包簽署。正式營運錢包的建置與切換另行交付。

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
| v0.13 | 2026-12-08 | Step 3 上 Dev。拿掉 §1.4 的「Step 3 之前」限制與 §5.2 的替代確認方式：`GET` 跟著審核與執行更新，與 webhook 一致；建錢包請用 `result.walletId`（`walletId` 等於 `requestId` 不是對外契約）。新增 §7.7 入金（`DEPOSIT_DETECTED` → 申報 → Aegis 審核 → 入帳）與入金查詢、申報端點；§10 webhook 契約定案（body 欄位、`DEPOSIT_DETECTED`、啟用前已產生的通知、補查與重送的欄位與錯誤）；§6 `409 DUPLICATE_REQUEST` 的 `data.result` 改成目前的狀態；§11 新增 `DEPOSIT_NOT_DECLARABLE`、`WEBHOOK_DELIVERY_SKIPPED`、重送的 429、申報可重送的 500；§12、§13 標出 Step 3 端點。（12/09 補：Dev 憑證 `dq-dev-1` 改用 DQ 提供的公鑰建立（§2 的 A），IP 先用 Aegis 辦公室、webhook 先用 DQ 指定的 webhook.site。） |
| v0.12 | 2026-12-04 | Step 2 上 Dev。新增 §1.4 目前開放的範圍與 Step 3 之前的限制、§5.2 Step 3 之前怎麼確認完成（建錢包等操作的 `GET /v1/requests/{referenceId}` 停在建單當下的狀態）。§4 補列表分頁與查詢參數；§6 補冪等 409 的各種情況（含第一次回 422 的重送、哪些錯誤不佔用 referenceId）；§7.1 寫明 API 客戶錢包的入金在 Step 3 之前不會入帳，Step 3 改由 DQ 收通知後代客戶申報；§7.2 補申請與錢包的欄位規則（`countryOfCitizenship` 只收已分配的 ISO 3166-1 alpha-2 大寫代碼，英國是 `GB`）、自動核准的重試、partner 停用後申請轉人工；§9 `onChainAmount` 在 Step 4 之前為 null、`GET /v1/clients` 列出已停用的連結；§11 `KYT_UNAVAILABLE` 至少隔 5 分鐘再重送；§12 標出各端點開放的 Step。（12/07 補：Dev 測試憑證在 Step 2、3 一起交付時提供，金鑰由 Aegis 產生，DQ 先提供固定對外 IP 與 webhook URL。） |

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

本版適用於 Dev 啟用本次聯測設定後，透過 Open API 新部署的測試代幣。既有代幣（含 USDSN27）沿用部署時的角色分工。正式環境切換時另行提供操作說明。

### 1.3 跟熱錢包最大的不同

- **每一筆錢包與代幣操作都要 Aegis 人工審核**才會執行，API 只負責發起。客戶申請則依 Aegis 替 DigiQuick 設定的模式：人工核准或自動核准。
- **寫入是非同步的**：建立成功回 `202`，結果等 webhook 或查詢；正式環境是離線簽章，一筆可能要好幾個小時。
- 暫停、凍結、強制轉移、停用合約只能由 Aegis 在後台操作，發生在你們的代幣上時會收到 webhook。
- **白名單由 Aegis 把關。** DQ 送出 `SET_ALLOWLIST`／`BATCH_SET_ALLOWLIST` 申請。Aegis 核准後，由該代幣持有 `ALLOWLIST` 的 custodian 測試錢包簽署並支付測試 gas。
- 新錢包一律要 Aegis 核准；客戶申請在人工核准模式下也要等 Aegis。投資人多時要預留作業時間。

### 1.4 Dev 目前開放的範圍（Step 3）

| 已開放 | 尚未開放（呼叫回 `404 NOT_FOUND`） |
|---|---|
| `/healthz`、`/v1/me`；客戶申請與查詢；建錢包、錢包查詢、加入提領白名單；登記與查詢外部地址；入金查詢與申報；`/v1/requests…`、`/v1/operations/{operationId}`；webhook 與補查、重送 | CMTAT（條款、部署、合約操作、代幣與持有人查詢）與提領：Step 4 |

各端點開放的 Step 也標在第 12 節。目前請注意：

- 錢包資產的 `onChainAmount` 在 Step 4 之前一律為 `null`（§9）。
- Dev 不要求 KYT（`/v1/me` 的 `kytRequiredNetworks` 為空陣列），Conflux testnet 的地址沒有評分也會受理。

## 2. 接入前準備

| # | DigiQuick 準備 | Aegis 提供 |
|---|---|---|
| 1 | 二選一：(A) 自己產生 RSA 金鑰，給 Aegis **公鑰**；(B) 請 Aegis 產生，Aegis 會給你們一次私鑰檔 | API key（以及 B 的私鑰檔） |
| 2 | 後端固定對外 IP | — |
| 3 | 接收 webhook 的 HTTPS URL | webhook secret（只給一次） |
| 4 | 需要的權限（3.4） | 各環境 base URL |

**Dev 聯測的憑證**（2026-12-09 建立）：

| 項目 | 內容 |
|---|---|
| 名稱 | `dq-dev-1` |
| 金鑰 | 上表的 A：DQ 提供的 3072-bit 公鑰（SPKI SHA-256 指紋 `eec02a2afe502cfdccc4156ab4ba51af800035e809128eb61ca54a06237e15e4`）；私鑰由 DQ 保管 |
| scope | `READ`、`CLIENT_WRITE`、`WALLET_WRITE`、`WEBHOOK_MANAGE`（Step 4 再加 `CMTAT_WRITE`、`WITHDRAWAL_WRITE`） |
| IP 白名單 | 目前是 Aegis 辦公室的對外 IP（`60.250.98.137/32`）；DQ 後端的固定對外 IP 確定後請提供，Aegis 再更新 |
| 到期 | 2027-06-30 |
| webhook | 暫時送到 DQ 指定的 `https://webhook.site/1094a33f-…`（已啟用）；正式的接收 URL 確定後請提供，Aegis 會換 URL，secret 不變（要換 secret 請另外說） |

API key 與 webhook secret 由 Aegis 另外交付，請不要放進程式碼庫或聊天紀錄。正式環境再依上表選擇 A 或 B。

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

不符合時的結果（以 dev 使用的代理 Traefik 3.3.7 實測；正式環境的代理要另行實測，結果不同時會更新）：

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

dev 實測的格式（2026-11-27）：

| status | `Content-Type` | body | `X-Request-Id` | `Retry-After` |
|---|---|---|---|---|
| 413（body 超過 16 MB） | 沒有 | 純文字 `Request Entity Too Large` | 沒有 | 沒有 |
| 429（來源位址限流） | 沒有 | 純文字 `Too Many Requests` | 沒有 | `1`（秒），另有非標準的 `X-Retry-In`（例如 `26.6ms`），請以 `Retry-After` 為準 |

> 這是 dev 入口的實測結果。正式環境的入口不同，格式可能不一樣，請照樣以「先看 status、body 不一定是 JSON、有 `Retry-After` 才照它等」處理，不要依賴上表的文字內容。

兩種 429 要分開看：

| | 應用程式的 429 | 入口的 429 |
|---|---|---|
| 依據 | 每個**憑證**每分鐘的請求數（預設 120，依環境設定） | 來源**位址**的請求速率 |
| body | JSON：`{ "success": false, "data": { "code": "RATE_LIMITED", "retryable": true, … } }` | 純文字（dev 實測 `Too Many Requests`） |
| `Retry-After` | 一定有（秒） | dev 實測有（`1`）；其他環境不保證 |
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

- **不佔用** referenceId，修正後可以用同一個重送：`400`；路徑上的客戶、錢包或入金不存在、不屬於你們的 `404`；`409 REQUEST_IN_PROGRESS`、`409 WALLET_LOCKED_BY_PENDING_UPDATE`；`retryable` 為 true 的 `502` 與 `500`（入金申報偶發的 `500 INTERNAL_ERROR` 帶 `retryable: true` 時，表示沒有寫入任何東西）。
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
| 發行方 | custodian 測試錢包 | 由 Aegis 審核的 allowlist、暫停及凍結等管控操作 | 要 |

DQ 用同一個發行方的建錢包端點建立 admin、maker 和 custodian 三個不同錢包。需要持有未分配的代幣時，再建發行持有錢包。各筆建單完成後保存 `result.walletId`，以發行方的錢包查詢取得地址。Dev 的 `cmtatCustodianWallets` 回 `[]`，可以直接進行角色授權。

聯測暫按 Aegis 在測前人工補測試 CFX 安排。DQ 提供 admin、maker、custodian 與要提領的投資人託管地址，雙方在首次送單前確認餘額與補幣窗口。每筆 gas 由實際簽名錢包支付。

**入金要由 DQ 申報才會入帳。** 這些客戶只透過 API 操作，沒有能登入冷錢包申報入金的使用者。從外部轉進錢包的 CFX 或代幣（包括 Aegis 補的測試 CFX）鏈上到帳後，冷錢包會送 `DEPOSIT_DETECTED`，DQ 代客戶申報、Aegis 審核後才入帳，`confirmedAmount` 才會增加（§7.7）。冷錢包自己執行的 CMTAT 發行、銷毀等操作照常記帳，不需要申報。

### 7.2 準備

```
① POST /v1/client-requests（kind=ISSUER）              申請發行方，Aegis 核准後 webhook 帶回 clientId
② POST /v1/client-requests（kind=INVESTOR）× N         每位投資人
③ POST /v1/clients/{issuerId}/wallets                    分別建立 admin、maker、custodian，視需要另建發行持有錢包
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
- **Aegis 停用你們的 partner 期間，所有請求回 `401`。** 停用前送出、還在等自動核准的申請，以及送出時剛好碰上停用的申請，**一律改由 Aegis 人工核准**，partner 重新啟用後也不會自動核准；只有重新啟用之後送出的申請才照自動核准。這些申請的狀態仍是 `PENDING_AEGIS_REVIEW`，只是要等人工。
- `externalId` 在 DigiQuick 內須唯一，涵蓋三種申請。已有審核中或已核准的申請使用的 `externalId`，再申請回 `422 CLIENT_EXTERNAL_ID_EXISTS`（佔用該次的 `referenceId`）。申請被拒後，可沿用原 `externalId`，另用新的 `referenceId` 重新申請。
- 核准後的客戶會出現在 `GET /v1/clients`；`GET /v1/requests?clientId=` 也會連同這筆申請一起列出。

```json
{ "referenceId": "dq-c001-wallet-custodian", "name": "Demo Note custodian", "network": "CONFLUX_TESTNET", "usage": "Demo Note allowlist and controls" }
```

```json
{ "referenceId": "dq-investor-0002-wl-01", "name": "Self-custody", "network": "CONFLUX_TESTNET", "address": "<投資人自己的測試網地址>" }
```

- ⑤ 只能登記投資人**自己的**地址，會做 KYT。正式環境 Conflux 的 KYT 接上前，⑤ 和提領會回 `422 KYT_NOT_AVAILABLE_FOR_NETWORK`。Dev 不要求 KYT；KYT 查詢暫時失敗時回 `502 KYT_UNAVAILABLE`，至少隔 5 分鐘再用同一個 `referenceId` 重送（第 11 節）。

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
⑪ POST …/calls  BATCH_SET_ALLOWLIST（申請）                   投資人託管錢包、投資人自己的外部地址，以及有使用的發行持有錢包。Aegis 核准後由 custodian 測試錢包簽署
⑫ POST …/calls  BATCH_MINT                                   直接發到投資人託管錢包
```

**每一步要等前一步完成再送**（收到 `202` 只代表受理，Aegis 可能還沒審核）。太早送出時，下一步會因為條件還不成立回 422，而這種 422 會佔用該次的 `referenceId`，之後要換新的 `referenceId`：

| 下一步 | 要先確認 |
|---|---|
| ⑨ 指派角色 | ⑧ 部署 `COMPLETED`，並取得 `cmtatTokenId` |
| ⑪ 申請 allowlist | ⑨ 六筆都 `COMPLETED`，⑩ 的 `roles` 都是 `onChainGranted: true` |
| ⑫ 發行、7.4 的提領 | ⑪ `COMPLETED`（對象已在 allowlist） |

**⑦ 上傳條款**：PDF 以 base64 放在 JSON 內（所以這個端點的 body 上限是 15 MB，其他端點 1 MB，見 3.7）；不用 `referenceId`。

```json
{ "fileName": "demo-note-terms.pdf", "contentBase64": "<PDF 的 base64>", "isPublic": true }
```

`contentBase64` 解碼後必須是 PDF（開頭為 `%PDF`），大小不超過 10,000,000 bytes。回 `201`，回應內含文件 ID，用在 ⑧ 的 `termsDocumentId`。

**⑧ 部署 CMTAT v3.0.0 Allowlist**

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

`decimals` 可填 0–18 的整數，部署後固定。本範例使用 `0`，發行 100 單位時，API 的 `amount` 填字串 `"100"`。其他精度的換算見第 4 節。部署請求狀態為 `COMPLETED` 後，取 `result.cmtatTokenId` 作為 ⑨ 的路徑參數。

**⑨ 指派六個角色**

admin 簽署六筆 `GRANT_ROLE`，每筆使用自己的 `referenceId`。

| 接受授權的錢包 | `role`（每筆選一個） | `walletId` |
|---|---|---|
| 發行方的 maker | `MINTER`、`BURNER` | 必填，maker 錢包 ID |
| 發行方的 custodian 測試錢包 | `ALLOWLIST`、`PAUSER`、`ENFORCER`、`ERC20ENFORCER` | 必填，四筆使用同一個 custodian 測試錢包 ID |

- 六個角色的 `GRANT_ROLE` 與 `REVOKE_ROLE` 都要帶 `walletId`，漏填回 `400 VALIDATION_ERROR`。請使用本發行方、同鏈的錢包。maker 與 custodian 各自獨立。
- 撤銷時從代幣的 `roles[]` 找出目前持有該角色的 `walletId` 再送。更換角色錢包須等舊授權撤銷完成後再授予新錢包。尚無持有者時撤銷回 `422 CMTAT_STATE_UNCHANGED`。缺少 `ALLOWLIST` 授權時，白名單申請回 `422 CMTAT_ROLE_NOT_ASSIGNED`。

例如將發行權限授予 maker：

```json
{
  "referenceId": "dq-demo-note-grant-minter-001",
  "action": "GRANT_ROLE",
  "role": "MINTER",
  "walletId": "<發行方 maker 錢包 ID>"
}
```

將白名單角色授予 custodian 測試錢包，其他三個管控角色各用新的 `referenceId` 送出。

```json
{
  "referenceId": "dq-demo-note-grant-allowlist-001",
  "action": "GRANT_ROLE",
  "role": "ALLOWLIST",
  "walletId": "<發行方 custodian 測試錢包 ID>"
}
```

`⑪` 用 `/calls` 申請加入 allowlist。`202` 表示受理，Aegis 核准後由持有 `ALLOWLIST` 的測試錢包簽署。等查詢或 webhook 顯示 `COMPLETED` 再發行。建單時測試 CFX 不足會回 `422 INSUFFICIENT_GAS_FEE`，請聯絡 Aegis，確認補足後用新的 `referenceId` 重送。已收到 `202` 的單以原 ID 查結果，避免重複送單。移出時將 `allowlistStatus` 填為 `false`。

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
| 受理後、送出前就失敗 | — | 沒有上鏈 | 鎖住的數量解除，不扣 gas |

建議同一個錢包的代幣異動等前一筆有結果再送下一筆；大量對象用 `BATCH_*`（每筆最多 20 個）。

- 同一檔代幣的角色指派（GRANT_ROLE／REVOKE_ROLE）建單時一次只處理一筆：前一筆還在送出（還沒拿到 `202`）時，下一筆回 `409 REQUEST_IN_PROGRESS`，**不佔用** `referenceId`，稍後用同一個 `referenceId` 重送。
- 同一個角色已經有一筆還沒結束的指派（審核中、處理中、或 `TIMEOUT` 還沒有結論）時，回 `422 CMTAT_ROLE_OPERATION_IN_PROGRESS`，**會佔用** `referenceId`；等前一筆有最終結果後，用新的 `referenceId` 重送。不同角色的指派可以同時排隊。
- 同一管控錢包的白名單申請依序上鏈。大量對象可合併成 `BATCH_SET_ALLOWLIST`。

### 7.7 入金（API 客戶的託管錢包）

```
鏈上到帳 → 冷錢包偵測（Dev 約每分鐘）→ webhook DEPOSIT_DETECTED（status = PENDING_DECLARATION）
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

同時有多個問題時，依上表由上到下回第一個。除了 404 之外，這些錯誤都佔用 referenceId（第 6 節）。

## 8. 合約操作（`POST /v1/clients/{issuerId}/cmtat/tokens/{cmtatTokenId}/calls`）

`SET_ALLOWLIST` 和 `BATCH_SET_ALLOWLIST` 沿用此路由提出申請，結果走既有 `OPERATION_STATUS_CHANGED`，也可用原 `referenceId` 查詢。

| action | 欄位 | 簽名錢包 |
|---|---|---|
| `SET_ALLOWLIST`（申請） | `target`、`allowlistStatus` | 持有 `ALLOWLIST` 的 custodian 測試錢包 |
| `BATCH_SET_ALLOWLIST`（申請） | `targets`（1–20）、`allowlistStatus` | 同上 |
| `MINT` | `target`、`amount` | maker |
| `BATCH_MINT` | `targets`（1–20，每筆含 `amount`） | maker |
| `BURN` | `target`、`amount` | maker |
| `BATCH_BURN` | `targets`（1–20，每筆含 `amount`） | maker |
| `BURN_AND_MINT` | `from`、`burnAmount`、`to`、`mintAmount` | maker |
| `GRANT_ROLE`、`REVOKE_ROLE` | `role`、`walletId` 必填。maker 兩個角色帶 maker ID，custodian 四個角色帶 custodian 測試錢包 ID（§7.3） | admin |
| `SET_NAME`、`SET_SYMBOL`、`SET_TOKEN_ID`、`SET_INFORMATION` | `value` | admin |
| `SET_TERMS` | `termsName`、`termsDocumentId` | admin |

對象（`target`、`from`、`to`、`targets[]`）二選一：

| 寫法 | 可以是 |
|---|---|
| `{ "walletId": "…" }` | 發行方自己的託管錢包；已連結投資人的託管錢包 |
| `{ "whitelistedWalletId": "…" }` | 發行方自己登記的外部地址；已連結投資人登記的**自己的**外部地址 |

## 9. 查詢

| API | 用途 |
|---|---|
| `GET /v1/me` | 憑證、可用網路、哪些網路要求 KYT、webhook 設定（回應見下） |
| `GET /v1/clients?kind=&externalId=&limit=&cursor=`、`/v1/clients/{clientId}` | 已連結的客戶。列表也包含被 Aegis 停用的連結（`linkState: "DISABLED"`），單筆查詢停用的客戶回 `404`。`name`：公司是公司名稱，個人是 `firstName lastName`；`createdAt` 是連結建立的時間。Dev 的 `cmtatCustodianWallets` 回 `[]`，custodian 測試錢包可從發行方錢包列表查到 |
| `GET /v1/client-requests/{referenceId}` | 客戶申請進度 |
| `GET /v1/clients/{clientId}/wallets?limit=&cursor=`、`…/{walletId}` | 錢包、提領白名單、資產。只列建立完成的錢包。`confirmedAmount`、`lockedAmount` 是冷錢包帳上的數量；**`onChainAmount` 在 Step 4 之前一律為 `null`**，鏈上餘額跟 Step 4 一起提供 |
| `GET /v1/clients/{clientId}/whitelisted-wallets?limit=&cursor=`、`…/{id}` | 該客戶登記的自己的外部地址 |
| `GET /v1/clients/{issuerId}/cmtat/terms-documents/{id}` | 條款 |
| `GET /v1/clients/{issuerId}/cmtat/tokens`、`…/{cmtatTokenId}` | `roles[]` 中已指派的 maker、custodian 測試錢包都回 `walletKind: "ISSUER_WALLET"`、實際 `walletId` 和 `address`。用 `role` 區分用途，用 `onChainGranted` 確認鏈上授權。未指派時 `walletKind`、`walletId`、`address` 都是 null |
| `GET …/cmtat/tokens/{cmtatTokenId}/holders?type=ISSUER_CUSTODY\|ISSUER_EXTERNAL\|INVESTOR_CUSTODY\|INVESTOR_EXTERNAL` | 持有人的 allowlist、凍結、餘額（每頁最多 25；要讀鏈，請不要同時大量翻頁） |
| `GET /v1/clients/{clientId}/deposits?status=&walletId=&limit=&cursor=`、`…/{depositId}` | 偵測到的入金與申報狀態（§7.7） |
| `GET /v1/requests/{referenceId}`、`GET /v1/requests?status=&operationType=&clientId=&createdAfter=&createdBefore=&limit=&cursor=` | 請求進度（§5.2）。列表只列已受理（202）的請求，不含被 Aegis 標記失敗的請求（請用 referenceId 查）；`operationType` 只篩操作類請求；`createdAfter`、`createdBefore` 要帶時區（`Z` 或 `+08:00`），都不含邊界 |
| `GET /v1/operations/{operationId}` | 查詢你們有權查看的 operation，包含 Aegis 對你們代幣做的操作 |

持有人查詢目前逐頁讀取鏈上資料。Aegis 正評估提供同一 finalized 區塊的持有人快照，包含快照區塊資訊和跨頁一致性，待介面確認後更新。

`GET /v1/me` 回應（`READ`）：

```json
{
  "success": true,
  "data": {
    "partnerId": "…",
    "partnerName": "DigiQuick",
    "credential": {
      "apiKey": "ak_…",
      "name": "dq-dev-1",
      "scopes": ["READ", "CLIENT_WRITE", "WALLET_WRITE", "CMTAT_WRITE", "WITHDRAWAL_WRITE"],
      "expiresAt": "2027-11-26T00:00:00.000Z"
    },
    "networks": ["CONFLUX_MAINNET", "CONFLUX_TESTNET", "ETHEREUM_SEPOLIA"],
    "kytRequiredNetworks": [],
    "webhook": { "url": "https://dq.example/aegis-webhook", "enabled": true }
  }
}
```

- `credential`：目前這組憑證（不含私鑰、公鑰）；`scopes` 依第 3.4 節的順序列出。
- `networks`：API 支援的網路；各環境實際使用哪一條鏈見第 13 節。
- `CONFLUX_MAINNET` 對應 Conflux eSpace 主網（chain ID `1030`）。比較同一網路的 `0x` 十六進位地址或 hash 時，可先統一轉成小寫。簽章與 webhook 驗簽使用原始資料。
- `kytRequiredNetworks`：要求 KYT 的網路。該環境啟用嚴格 KYT 政策時等於 `networks`，否則為空陣列（目前 dev 為空陣列）。列在這裡的網路，登記外部地址與提領都會做 KYT；網路尚未接上 KYT 時回 `422 KYT_NOT_AVAILABLE_FOR_NETWORK`（第 11 節）。
- `webhook`：沒有設定時為 `null`；webhook secret 不會回傳。

## 10. Webhook

### 10.1 語意

跟 Stripe 等服務的慣例相同：
- **至少送一次**：同一則可能重複送達，用 `X-Aegis-Callback-Id` 去重。
- **送達可能亂序**：冷錢包產生通知的順序是對的（同一筆請求的狀態只會往前推進，`seq` 遞增），但派送是併發的、有重試和重送，**晚的通知可能比早的先到**（例如先收到 `COMPLETED`、後收到 `PROCESSING`）。接收端請對每筆請求記錄已處理的 `seq`，**只有收到的 `seq` 比較大時才更新**。
- 中間狀態可能被跳過；**最終狀態一定會產生通知**。
- 送不到時會在 1 分鐘、5 分鐘、15 分鐘、1 小時、6 小時後重試，共 6 次，之後標為 `FAILED`，可以用 10.4 補查與重送。冷錢包無法保證你們的系統一定收到，請以查詢 API 為準做對帳。
- Aegis 對你們代幣的暫停、凍結、強制轉移、停用也會通知（`referenceId` 為 `null`，Step 4）。
- **Aegis 啟用你們的 webhook 之前就產生的通知，啟用後會一併送出**（例如憑證交付後先送的申請）。Step 3 上 Dev（2026-12-08）之前的通知不會送（狀態 `SKIPPED`，列表預設不列）。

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
| 422 | `ACTION_NOT_ALLOWED` | false | 這個 action 請 Aegis 在後台操作 |
| 422 | `NETWORK_NOT_SUPPORTED`、`KYT_NOT_AVAILABLE_FOR_NETWORK` | false | 看 `/v1/me`（`network` 不是 API 支援的值時是 400） |
| 422 | `KYT_FAILED` | false | 確認地址 |
| 422 | `CLIENT_EXTERNAL_ID_EXISTS` | false | externalId 已被審核中或已核准的申請使用（§7.2） |
| 422 | `MASTER_KEY_NOT_PROVISIONED` | false | 環境還沒準備好，聯絡 Aegis |
| 422 | `WHITELISTED_WALLET_INVALID`、`WALLET_UNCHANGED`、`DESTINATION_NOT_IN_WALLET_WHITELIST` | false | 確認外部地址與提領白名單 |
| 422 | `REQUESTER_NOT_ELIGIBLE`、`EXCEEDS_DAILY_LIMIT`、`WALLET_LOCKED` | false | 聯絡 Aegis |
| 422 | `DEPOSIT_NOT_DECLARABLE` | false | 入金不在可申報的狀態，`details.status` 是目前狀態（§7.7） |
| 422 | `WEBHOOK_DELIVERY_SKIPPED` | false | Step 3 上線前的通知不能重送（§10.4） |
| 429 | `RATE_LIMITED`（webhook 重送） | true | 同一則 60 秒內只能重送一次，依 `Retry-After` |
| 422 | `INSUFFICIENT_GAS_FEE`、`INSUFFICIENT_BALANCE` | false | 補 CFX、確認餘額 |
| 422 | `CMTAT_TRANSFER_NOT_ALLOWED` | false | 確認 allowlist、凍結、暫停 |
| 422 | `CMTAT_ROLE_NOT_ASSIGNED`、`CMTAT_SIGNER_ROLE_MISSING`、`CMTAT_ROLE_OPERATION_IN_PROGRESS` | false | 角色相關 |
| 422 | `CMTAT_TARGET_NOT_ALLOWLISTED`、`CMTAT_INVALID_TARGET`、`CMTAT_STATE_UNCHANGED`、`CMTAT_VALIDATION_FAILED` | false | 對象與狀態 |
| 422 | `SYMBOL_ALREADY_EXISTS`、`TERMS_DOCUMENT_NOT_FOUND`、`FEE_ESTIMATE_REJECTED` | false | — |
| 502 | `KYT_UNAVAILABLE`（KYT 服務錯誤或沒有評分） | true | **至少隔 5 分鐘**再用同一個 referenceId 重送：同一個地址沒有評分的結果會保留 5 分鐘，太早重送仍是 502（服務本身故障的結果不保留） |
| 502 | `FEE_ESTIMATE_UNAVAILABLE`、`CHAIN_READ_FAILED`、`FILE_STORAGE_UNAVAILABLE` | true | 稍後用同一個 referenceId 重試 |
| 502 | `KV_UNAVAILABLE` | false | 先查詢；結果不明時聯絡 Aegis |
| 500 | `INTERNAL_ERROR` | false | 先查詢；附 `X-Request-Id` 聯絡 Aegis |
| 500 | `INTERNAL_ERROR`（入金申報） | true | 沒有寫入任何東西，用同一個 referenceId 重送 |

- 入口直接回的錯誤（413、429、404、400，3.8）不在這張表內：沒有 `code`，也不一定是 JSON。

## 12. API 一覽

| Method | Path | scope | Dev 開放 |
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
| POST／GET | `/v1/clients/{issuerId}/cmtat/terms-documents`（GET `…/{id}`） | CMTAT_WRITE／READ | Step 4 |
| POST | `/v1/clients/{issuerId}/cmtat/deployments` | CMTAT_WRITE | Step 4 |
| GET | `/v1/clients/{issuerId}/cmtat/tokens`、`…/{cmtatTokenId}`、`…/{cmtatTokenId}/holders` | READ | Step 4 |
| POST | `/v1/clients/{issuerId}/cmtat/tokens/{cmtatTokenId}/calls` | CMTAT_WRITE | Step 4 |
| POST | `/v1/clients/{clientId}/withdrawals` | WITHDRAWAL_WRITE | Step 4 |
| GET | `/v1/operations/{operationId}` | READ | Step 3 |
| GET／POST | `/v1/webhook-deliveries`、`…/{callbackId}/redeliver` | WEBHOOK_MANAGE | Step 3 |

尚未開放的端點回 `404 NOT_FOUND`。

## 13. 環境

| 環境 | 網路 | base URL |
|---|---|---|
| dev | Conflux eSpace testnet | `https://open-api.vault.dev.aegiscustody.com`（只開放 IP 白名單內的來源，請先提供後端的固定對外 IP）。2026-12-04 起含 Step 2，2026-12-08 起含 Step 3 |
| stg | Conflux eSpace testnet | 另行提供部署時點及適用契約 |
| 正式 | Conflux eSpace 主網 | 營運錢包切換、Conflux KYT 與營運驗收後另行提供 |

- 每個環境的憑證、webhook secret、客戶各自獨立。
