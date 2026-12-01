# DigiQuick bond 冷錢包 CMTAT：M1 冷錢包基礎元件開發紀錄

- 日期：2026-11-30
- 依據：[開發功能與工時估算](digiquick-bond-cmtat-dev-estimate.html) 的 M1、[整體改動說明](digiquick-bond-cmtat-vault-changes.md) 第 7、7.3、7.4、8 節、[串接指南 v0.7](digiquick-integration-guide-v0.7.md)
- 流程：[DigiQuick 開發流程](digiquick-development-workflow.md)
- Repo：`digiquick-api`
- 分支：`v2/feature/m1-vault-foundation`（從 `origin/v2/develop` 開，基準 `fa9169a`，已含 M0）
- Commit：`93b532d feat: add cold-wallet (Aegis vault) building blocks`、`3e758e8 fix: keep webhook-confirmed statuses and used-up referenceIds`（第一輪 review 修正）、`279b450 fix: keep unknown requests unknown, resend in queue order, no resend on close`（第二輪 review 修正）、`ba0696b fix: do not send a resend while a later request in its queue is at Aegis`（第三輪 review 修正）、`ffaa3d0 fix: serialize claims on the same queue across main and listener`（第四輪 review 修正），見第 4 節
- PR：[digiquick-api#53](https://github.com/DigitalAssetClearingServiceLimited/digiquick-api/pull/53)，base `v2/develop`
- 狀態：四輪 review 共七個問題已修正（2026-12-01 已在 PR 留言回覆第二到四輪），等待 reviewer 重新檢查與合併

M1 估算 22 人天（後端 20、admin 2）。後端各項都已完成；admin 例外佇列頁面還沒做，後端 GraphQL 已備好：

| 項目 | 估算 | 結果 |
| --- | --- | --- |
| API client | 3 | 完成 |
| 請求與意圖模型 | 3 | 完成 |
| webhook endpoint | 2 | 完成 |
| 對帳 cron | 2 | 完成（holders 與登記冊比對留到 M9） |
| 排隊 | 2 | 完成 |
| 錯誤處理與例外佇列 | 2 + admin 2 | 後端完成；admin 頁面未做 |
| 冷錢包 mock server | 5 | 已存在（`mockserver` repo），本次只拿來測試，沒有改動 |
| 設定 | 1 | 完成 |

## 1. 架構

新模組 `core/vault/`（別名 `@@vault/*`，tsconfig 與 jest 都已加）：

```
core/vault/
  models/        純邏輯，沒有 I/O：狀態、錯誤分流、seq 規則、意圖狀態、請求 builder、設定
  services/      vault-signer、rate-limiter、vault-api-client、vault-request-service、vault-webhook-service、cron-vault-reconcile
  repositories/  VaultRequestRepo、BusinessIntentRepo、VaultCallbackRepo
  controllers/   POST /aegis-vault/webhook
  dto/、resolvers/  admin 例外佇列的 GraphQL
  vault.module.ts               main、listener 共用
  vault-api.module.ts           main：webhook 與 GraphQL
  cron-vault-reconcile.module.ts  listener：對帳 cron
```

流程（改動說明第 7 節）：

1. 業務模組呼叫 `VaultRequestService.createIntent()`，建立 `BusinessIntent` 和 1..N 筆 `VaultRequest`（狀態 `QUEUED`）。可以傳入既有的 `Transaction`，跟業務資料同一個交易建立，commit 後才送出。
2. 送出：main 在建立後立刻在背景送；listener 的 cron 每分鐘補送。用 `UPDATE … FOR UPDATE SKIP LOCKED` 認領，main 與 listener 同時跑也不會重送。
3. 結果從三個地方進來：送出的回應、webhook、輪詢。都經過同一個 `applyView()`，依 seq 與狀態順序決定要不要更新。
4. 請求全部完成、且意圖已 sealed，意圖變 `COMPLETED`。commit 後發 `vault.request-changed`、`vault.intent-changed`（EventEmitter2），M3、M5 之後掛在這兩個事件上推進業務狀態。

多步驟流程（例如發行方開戶：先申請客戶，拿到 `clientId` 才能建錢包）：建立時 `sealed: false`，收到客戶申請完成的事件後用 `appendRequests(intentId, specs, { seal: true })` 加上 4 個錢包。

請求一律用 `VaultRequests.*` builder 建立（`clientRequest`、`createWallet`、`createWhitelistedWallet`、`addToWalletWhitelist`、`deployCmtat`、`cmtatCall`、`withdrawal`），路徑、`operationType`、排隊鍵都由 builder 決定，也會檢查 referenceId 格式（1–64 字元，英數字、`-`、`_`）和批次上限 20。

## 2. 各元件

### API client（`vault-api-client.ts`、`vault-signer.ts`）

- 簽章照指南 §3.2：`apiKey + timestamp + nonce + pathWithQuery + METHOD + body`，RSA-PSS SHA-256、salt 32、Base64；path 含 query string。
- body 存成送出時的**原始字串**（`VaultRequests.body` 是 `text`，不是 `jsonb`；jsonb 會重排 key）。同一個 referenceId 重試時原樣重送，每次換 nonce 和 timestamp。
- 限流：每個 process 一個滑動視窗，預設每分鐘 60 次（main、listener 各 60，合計在 Aegis 的 120 內），可用 `AEGIS_VAULT_RATE_LIMIT_PER_MIN` 調整（1–120）。
- 429：`Retry-After` 10 秒以內就地等待後重試（最多 2 次）；更長的交給排程依 `Retry-After` 延後。
- HTTP 錯誤不丟例外，回傳狀態碼與 body 給 `classifySubmission()` 分流；連不上或逾時丟 `VaultTransportError`，當成可重試（同一個 referenceId 重送是安全的，指南 §6）。

### 請求與意圖模型（3 張表，migration `1789000001000-CreateVaultTables`）

| 表 | 重點欄位 |
| --- | --- |
| `BusinessIntents` | `type`、`subjectType`、`subjectId`、`status`（`IN_PROGRESS`、`ATTENTION_REQUIRED`、`COMPLETED`、`FAILED`）、`sealed`、`context` |
| `VaultRequests` | `referenceId`（唯一）、`baseReferenceId`、`retryIndex`、`kind`、`operationType`、`cmtatAction`、`path`、`body`、`queueKey`、`queueOrder`、`status`、`isFinal`、`aegisRequestId`、`lastSeq`、`lastView`、`result`、`rejection`、`failure`、`lastError`、`attempts`、`nextAttemptAt`、`lockedUntil`、例外欄位、`retryOfId`／`supersededById` |
| `VaultCallbacks` | `callbackId`（主鍵，去重）、`seq`、`eventType`、`referenceId`、`payload` |

`VaultRequest.status` 是 Aegis 的六個狀態，加上 Aegis 受理前的本地狀態：`QUEUED`、`STATE_UNKNOWN`、`SUBMISSION_REJECTED`、`CANCELLED`。

改動說明第 8 節的 `VaultClient`、`VaultWallet`、`CmtatToken` 屬於業務資料，分別在 M3（開戶）、M5（建立合約）加；`VaultOperationEvent` 在 M9 加。M1 的 webhook 已經把 Aegis 後台操作事件（referenceId 為 null）原樣存進 `VaultCallbacks`，M9 可以從這裡補處理。

### webhook（`POST /aegis-vault/webhook`）

- `main.ts` 在這個路徑掛 `express.raw()`，排在 Nest 的 JSON parser 之前，HMAC-SHA256 用原始 bytes 驗（`timingSafeEqual`）。簽章錯誤 401；沒設定 secret 時 503。
- 同一個 DB 交易內：`INSERT callbackId … ON CONFLICT DO NOTHING`（已存在就是重複送達，直接回 200）→ `SELECT … FOR UPDATE` 鎖住請求 → 只有 `seq` 比 `lastSeq` 大才更新 → 重算意圖狀態。commit 成功才回 200，任何錯誤回 500，讓 Aegis 依退避重送。
- seq 用 BigInt 比較。最終狀態不會被較晚 seq 的非最終狀態覆蓋（記錄 seq，但不改狀態並記 log）。
- 送出的回應比 webhook 晚到時（沒有 seq），只在狀態往前推進時才套用，不會把 webhook 已推到 `COMPLETED` 的請求改回 `PENDING_AEGIS_REVIEW`。

### 對帳 cron（listener）

`VaultReconcileCron` 每分鐘（`VAULT_RECONCILE_CRON_TIME`）依序執行，任一步失敗不影響下一步，上一輪沒跑完就跳過：

1. 送出到期的 `QUEUED` 請求（每輪最多 50 筆）。
2. 輪詢還沒到最終狀態、5 分鐘內沒查過的請求（每輪 30 筆；客戶申請用 `GET /v1/client-requests/{ref}`，其他用 `GET /v1/requests/{ref}`）。
3. `TIMEOUT` 超過 24 小時 → 進例外佇列（`TIMEOUT_TOO_LONG`），繼續輪詢。
4. 列出 Aegis 標為 `FAILED` 的 webhook 派送，我們沒收到的請 Aegis 重送（每輪 10 筆）。

只在 `AEGIS_VAULT_API_BASE_URL` 有設定時才註冊。holders 與登記冊比對要等 M9 的登記冊。

### 排隊

`queueKey` 相同的請求一次只有一筆在 Aegis。`claimNextReady` 認領一筆請求前，同一 `queueKey` 只要有下列任一種請求就等待：

- **已送出還沒結束**：`STATE_UNKNOWN`、`PENDING_AEGIS_REVIEW`、`PROCESSING`、`TIMEOUT`（`IN_FLIGHT_STATUSES`），或 `QUEUED` 且正在送出（`lockedUntil` 未過期）。不論位置都會擋。
- **還沒送出且排在前面**：`QUEUED` 且隊列位置較前。

隊列位置是 `(COALESCE(queueOrder, id), id)`：第一次送出的請求 `queueOrder` 為 null，位置就是自己的 id；換新 referenceId 重送時沿用原請求的位置，所以會排在原請求後面還沒送出的請求之前，但仍要等已在 Aegis 的請求結束。

main 和 listener 都會送出請求，同一 `queueKey` 的認領用 PostgreSQL advisory lock 序列化：先不加鎖挑出最多 10 筆候選，每筆各開一個交易，取得 `pg_advisory_xact_lock(QUEUE_LOCK_NAMESPACE, hashtext(queueKey))` 後，用一條 `UPDATE … RETURNING` 重新檢查上面的條件並認領（條件寫在 `READY_TO_CLAIM`）。這條語句在拿到鎖之後才開始，在 READ COMMITTED 下看得到前一個持鎖者已提交的認領。沒有 `queueKey` 的請求靠列鎖：後到的 UPDATE 會在拿到列鎖後重新評估條件。hash 碰撞只會讓兩個隊列互相等待。

| 鍵 | 套用 |
| --- | --- |
| `cmtat-roles:{cmtatTokenId}` | `GRANT_ROLE`、`REVOKE_ROLE`（指南 §7.3 ⑨ 的 409） |
| `cmtat-token:{cmtatTokenId}` | allowlist、mint、burn、burn-and-mint、提領 |
| `wallet:{walletId}` | 加入提領白名單（避免 `WALLET_LOCKED_BY_PENDING_UPDATE`） |

指南 §7.6 只要求「同一個錢包」依序，這裡改成「同一檔代幣」依序，比較保守、也比較簡單；搭配每批 20 個對象，速度應該夠。見第 6 節待決定。

### 錯誤處理與例外佇列（改動說明 §7.4）

| 情況 | 處理 |
| --- | --- |
| 送出後拿到錯誤，但 webhook 已經回報過狀態 | 回應已過時，只記 log，不改狀態（下面各列的錯誤處理都只在請求還是 `QUEUED` 時套用） |
| `retryable: true`、429、連線錯誤、401 | 留在 `QUEUED`，指數退避（5 秒起、最多 10 分鐘）或依 `Retry-After`，同一個 referenceId。連續 20 次 → 例外 `RETRY_EXHAUSTED` |
| `409 DUPLICATE_REQUEST` | 取 `data.result` 當作第一次的回應；第一次是 422 時視為被拒，錯誤代碼用第一次的，並標為 referenceId 已消耗 |
| `409 REQUEST_STATE_UNKNOWN`、`502 KV_UNAVAILABLE`、`500` | `STATE_UNKNOWN` + 例外；只輪詢、不換 referenceId。查到結果後例外自動關閉；查到 404（Aegis 沒有紀錄）改回 `QUEUED` 用同一個 referenceId 重送；查到 422（Aegis 重放原本的拒絕）改成 `SUBMISSION_REJECTED`；查詢回其他 4xx（403 `SCOPE_NOT_ALLOWED`、400、401…）是查詢本身的問題，維持 `STATE_UNKNOWN`，只記 `lastError` |
| `400`、`422`、`403`、`404`、`REFERENCE_ID_CONFLICT` 等 | `SUBMISSION_REJECTED` + 例外。422 與 409 的拒絕記 `lastError.referenceIdConsumed = true` |
| `REJECTED` 且 `TECHNICAL_RETRY`；`FAILED` 且 `REQUEST_ABANDONED` | **自動**用新的 referenceId（`<原 referenceId>-r1`、`-r2`…）重送，舊的記 `supersededById` |
| 一般審核拒絕 | 例外 `AEGIS_REJECTED`，不自動重送 |
| 其他 `FAILED` | 例外 `EXECUTION_FAILED` |
| `TIMEOUT` | 不是最終狀態，繼續輪詢；超過 24 小時進例外 `TIMEOUT_TOO_LONG`，到最終狀態時自動關閉 |

admin GraphQL（給之後的例外佇列頁面）：

| | 權限 | 說明 |
| --- | --- | --- |
| `vaultRequests(exceptionStatus, status, businessIntentId, offset, limit)` | `VIEW_WALLETS` | `exceptionStatus: OPEN` 就是例外佇列 |
| `retryVaultRequest(id, newReference, note)` | `MANAGE_WALLETS` | `newReference: false` 同一個 referenceId 重送（只限重試次數用完，或 Aegis 沒有記錄的拒絕如 400、403、404；422 和所有 409 拒絕都不行）；`true` 換新的 referenceId 重送（只限 `SUBMISSION_REJECTED`、`REJECTED`、`FAILED`，`STATE_UNKNOWN`、`TIMEOUT` 不行） |
| `resolveVaultRequestException(id, note, cancel)` | `MANAGE_WALLETS` | 關閉例外；`cancel: true` 取消 Aegis 還沒受理的請求，排在後面的請求繼續送。請求還是 `QUEUED`（如 `RETRY_EXHAUSTED`）時不能用 `cancel: false` 關閉，否則下一輪會再送出；只能重試或取消 |

`api.graphql` 只加上這次新增的型別。repo 裡的 `api.graphql` 已經落後程式碼很多（缺 accounts receivable、carbon credit、hydropower 等），整份重新產生會多出約 400 行無關的差異，所以沒有一起更新。前端 codegen 讀的是已部署的 dev API，不受影響。

### 設定

- 新環境變數全部是**選填**，沒設時冷錢包整合關閉，既有部署不用改設定就能上：

  | 變數 | app | 說明 |
  | --- | --- | --- |
  | `AEGIS_VAULT_API_BASE_URL` | main、listener | mock 為 `http://localhost:4010` |
  | `AEGIS_VAULT_API_KEY` | main、listener | `ak_…` |
  | `AEGIS_VAULT_PRIVATE_KEY_PEM` | main、listener | RSA 私鑰 PEM，放 Secrets Manager；`\n` 會轉成換行 |
  | `AEGIS_VAULT_WEBHOOK_SECRET` | main | webhook HMAC secret |
  | `AEGIS_VAULT_RATE_LIMIT_PER_MIN` | main、listener | 預設 60 |
  | `VAULT_RECONCILE_CRON_TIME` | listener | 預設 `0 * * * * *`（每分鐘） |

- 前三個只設一部分時啟動失敗，避免設定錯了卻沒發現。
- `common/providers/network.ts` 加 `conflux-espace-mainnet`（chainId 1030）。
- README 的 env 範本已補上。

## 3. 驗證

| 項目 | 結果 |
| --- | --- |
| `yarn test` | 10 suites、85 tests 全過（新增 73 個單元測試，含 review 修正的 9 個）；整合測試預設跳過 |
| 整合測試（真的 Postgres + mock server） | 15 個情境全過（第 4 節的 7 個回歸情境在內）：發行方開戶（客戶申請 → 4 個錢包，經 webhook）、重複與較舊的 webhook、同一 queueKey 依序送出、一般拒絕進例外佇列與 admin 重送／關閉、`TECHNICAL_RETRY` 自動換 referenceId、retryable 故障後同一 referenceId 重送、`KV_UNAVAILABLE` → 輪詢 → Aegis 連結後恢復、送出被拒後 admin 取消 |
| 整合測試＋亂序與重複送達 | mock 設 `MOCK_WEBHOOK_JITTER_MS=400`、`MOCK_WEBHOOK_DUPLICATE_RATE=0.5`，全過（第一輪 review 修正後再跑一次也通過） |
| 實際啟動 main（Node 16） | `/aegis-vault/webhook` 有註冊；錯誤或缺少簽章回 401；mock 對真的 main 送 webhook，請求與意圖都推進到 `COMPLETED`，`lastSeq` 與 `VaultCallbacks` 正確；`vaultRequests` 未登入回 Unauthorized |
| `yarn build main`、`yarn build listener` | 成功 |
| `yarn lint`、`tsc --noEmit` | 通過 |

整合測試的執行方式（資料庫名稱必須以 `_it` 結尾，schema 會被清掉重建）：

```bash
cd digiquick-api
VAULT_IT_DATABASE_URL=postgres://<user>:<password>@127.0.0.1:5432/digiquick_vault_it \
VAULT_IT_MOCKSERVER_DIR=../mockserver \
yarn test core/vault/test
```

本機的 `dq-postgres` 容器裡多建了一個 `digiquick_vault_it` 資料庫給整合測試用，沒有動到 `digiquick`。

限制：

- listener 沒有實際啟動：它啟動時會開始對 Etherscan／RPC 輪詢。cron 的步驟有單元測試，cron 呼叫的 service 由整合測試涵蓋。
- 本機 Node 26 無法啟動 main：`jsonwebtoken` 依賴的 `buffer-equal-constant-time` 用到 Node 26 移除的 `SlowBuffer`。這是既有問題，CI 與正式環境用 Node 16 不受影響；本次用 Node 16 啟動驗證。
- 第一次在空資料庫啟動 main 時，建立 super admin 後寄信失敗（Mailgun 401）會讓整個 process 結束（未處理的 rejection）。這也是既有問題，跟本次無關。

## 4. Review 修正

### 第一輪

第一輪 review（PR #53）在隔離的 PostgreSQL 測試中找到兩個問題，暫緩合併。修正在 commit `3e758e8`。

| 問題 | 原因 | 修正 |
| --- | --- | --- |
| 高：較晚的 HTTP 錯誤覆寫 webhook 已確認的完成狀態。webhook 先把請求標成 `COMPLETED`，送出端稍後收到 500，又把請求改成 `STATE_UNKNOWN`、意圖改成 `ATTENTION_REQUIRED`，`isFinal` 卻還是 true | 送出結果的處理沒有檢查請求目前的狀態，錯誤回應一律套用 | 錯誤回應只在請求還是 `QUEUED` 時才套用（`submissionOutcomeApplies`）。webhook 已回報狀態後，過時的回應只記 log。成功的回應仍經過 `shouldApplyView`，不會倒退 |
| 中：管理端允許重送已被 Aegis 消耗的 referenceId | 422 包在 409 `DUPLICATE_REQUEST` 裡回報時，錯誤保留外層的 409，代碼卻換成內層的 422 代碼，所以「422 不行」與「`DUPLICATE_REQUEST` 不行」兩個檢查都沒擋到，`newReference: false` 把同一個 ID 重新排入佇列 | 錯誤資訊加 `referenceIdConsumed`（422、`REFERENCE_ID_CONFLICT`、包在 `DUPLICATE_REQUEST` 裡的拒絕都標為 true）。同一個 referenceId 重送改由 `canResendSameReference` 判斷，已消耗的和所有 409 拒絕都拒絕。換新的 referenceId 重送不受影響 |

回歸測試：

- 先寫測試，在舊程式上確認失敗，再修正：
  - 整合測試「webhook 已完成、送出回應卻是 500」：舊程式上請求變成 `STATE_UNKNOWN` 並開了例外，跟 review 描述的一樣。
  - 整合測試「第一次的 422 回應遺失，重送時拿到包著 422 的 `DUPLICATE_REQUEST`」：舊程式沒有標記 referenceId 已消耗。
- 單元測試：`submissionOutcomeApplies` 與 `canResendSameReference` 的各種狀態與錯誤組合，以及 `referenceIdConsumed` 的標記。
- 修正後：`yarn test` 85 個、整合測試 10 個（含亂序與重複送達）、`yarn build main`、`yarn build listener`、`yarn lint`、PR CI 都通過。

### 第二輪（2026-12-01）

reviewer 審查 `3e758e8`，在隔離的 PostgreSQL＋mockserver 重現三個請求處理問題，暫緩合併。修正在 commit `279b450`，並在 PR 留言回覆。

| 問題 | 原因 | 修正 |
| --- | --- | --- |
| 高：查詢權限錯誤可能導致重複操作。輪詢 `STATE_UNKNOWN` 的請求時 Aegis 回 403 `SCOPE_NOT_ALLOWED`，請求被標成 `SUBMISSION_REJECTED`；管理員可以換新的 referenceId 重送，若原請求其實已受理，同一筆操作會執行兩次 | `applyPollResult` 把 404 以外的 4xx（429、401 除外）都當成「原請求被拒」，但那些錯誤是查詢本身的問題 | 只有查詢回 **422** 才轉成 `SUBMISSION_REJECTED`：查詢一筆被 422 拒絕的 referenceId 時，Aegis 會原樣重放那次 422（mockserver `GET /v1/requests/:referenceId` 同樣行為），這是唯一能證明 referenceId 已被佔用的回應。其他 4xx 維持 `STATE_UNKNOWN`、例外保持開啟，只記 `lastError` |
| 中：自動重送改變同一隊列的順序。第一筆角色指派遇到 `TECHNICAL_RETRY` 後，重送取得較大的 id，第二筆角色指派先於重送送出 | `claimNextReady` 依 id 排序與判斷「前面還有未完成的請求」；原請求進入 `REJECTED` 後不再擋隊列，重送的 id 又比第二筆大 | `VaultRequests` 新增 `queueOrder`（可為 null）。`createResend` 設成 `queueOrder ?? id`，沿用原請求的位置；`claimNextReady` 的排序與擋隊列判斷都改用 `(COALESCE(queueOrder, id), id)`。admin 換 referenceId 重送也套用 |
| 中：關閉重試耗盡的例外會再次送出。管理員以預設的 `cancel: false` 關閉 `RETRY_EXHAUSTED` 例外後，請求仍是 `QUEUED`，下一輪對帳又會送出 | `resolveException` 只關閉例外，沒有處理仍在佇列中的請求 | 請求是 `QUEUED` 時，`cancel: false` 回錯誤，請管理員改用重試或取消。其他狀態行為不變，GraphQL schema 沒有變動 |

回歸測試：

- 新增 3 個整合測試，對應上面三個情境。把 repo 與 service 的修正邏輯還原成 `3e758e8`（保留新欄位以便編譯）時三個都失敗，修正後通過。佇列順序的測試以「第二筆在重送前沒有送出、送出時間晚於重送」為主要斷言，`queueOrder` 的值放在最後檢查。
- 修正後：`yarn test` 85 個、整合測試 13 個、`yarn lint`、`yarn build main`、`yarn build listener` 都通過。
- `queueOrder` 直接加在本 PR 的 migration `1789000001000-CreateVaultTables`（PR 尚未合併，沒有另開 migration）。
- 執行時遇到的小事：這台機器沒有設定 git 身分，commit 時用 `-c user.name/user.email` 沿用前兩個 commit 的作者，沒改 git config；`gh pr edit` 因為 GitHub 停用 Projects (classic) 而失敗，PR 說明改用 REST API（`gh api -X PATCH …/pulls/53`）更新。

### 第三輪（2026-12-01）

reviewer 重審 `279b450`，發現新的隊列排序引入手動重送的回歸，暫緩合併。修正在 commit `ba0696b`，並在 PR 留言回覆。

| 問題 | 原因 | 修正 |
| --- | --- | --- |
| 中：手動重送提早送出。同一隊列第一筆被拒、第二筆已在 Aegis 審核時，管理員用新的 referenceId 重送第一筆，重送沿用第一筆的位置並立即送出，兩筆同時等待審核。`3e758e8` 會等第二筆完成才送 | `279b450` 的 `claimNextReady` 只把「位置較前、還沒結束」的請求當成阻擋。重送的位置在第二筆之前，已送出的第二筆就擋不住它 | 阻擋條件拆成兩條：已送出還沒結束的請求（`IN_FLIGHT_STATUSES`，或 `QUEUED` 且正在送出）不論位置都擋；`QUEUED` 的請求只擋位置在它後面的。位置只決定還沒送出的請求誰先送。不再使用的 `QUEUE_BLOCKING_STATUSES` 刪除 |

與 `3e758e8` 的差別：如果第二筆審核中時還有第三筆在排隊，重送會在第二筆結束後、第三筆之前送出（`3e758e8` 排在第三筆之後）。這是保留原位置的結果，已在 PR 留言請 reviewer 決定是否改成排到最後。

回歸測試：

- 新增整合測試「holds a manual resend while a later request in the same queue is at Aegis」：同一隊列三筆，第一筆被拒、第二筆審核中時 admin 換 referenceId 重送第一筆。檢查重送與第三筆都維持 `QUEUED`、第二筆核准後才送出重送、第三筆在重送之後才送出。
- 這個測試第一版在 `279b450` 上也通過，沒抓到問題：`retry()` 會在背景啟動送出（`kickSubmit`），測試在背景送出完成前就檢查了。補上等待背景送出完成後，在 `279b450` 的隊列邏輯上失敗（重送變成 `PENDING_AEGIS_REVIEW`），修正後通過。之後寫類似測試，在 `retry()`／`createIntent()` 之後要先等 `submitting` 結束再斷言。
- 修正後：`yarn test` 85 個、整合測試 14 個、`core/vault` 的 eslint、`yarn build main`、`yarn build listener` 都通過。

### 第四輪（2026-12-01）

reviewer 重審 `ba0696b`，發現同一隊列仍可能被兩個服務同時送出，暫緩合併。修正在 commit `ffaa3d0`，並在 PR 留言回覆。

| 問題 | 原因 | 修正 |
| --- | --- | --- |
| 中：main 與 listener 並行認領同一隊列。listener 已認領第二筆、交易尚未提交時，main 看不到那筆認領，仍認領並送出第一筆的手動重送，兩筆都進入 `PENDING_AEGIS_REVIEW` | `claimNextReady` 是一條 `UPDATE … WHERE id = (SELECT … FOR UPDATE SKIP LOCKED)`。列鎖只鎖住被認領的那一列；隊列檢查讀的是已提交的資料，看不到對方對同一隊列另一筆尚未提交的認領 | 同一 `queueKey` 的認領用 advisory lock 序列化：先挑候選，再逐筆在交易內取得隊列鎖、重新檢查並認領（見第 2 節「排隊」）。送出、輪詢、webhook、schema 都沒有變動 |

回歸測試：

- 新增整合測試「does not claim a request while another submitter has an uncommitted claim in its queue」：直接寫入三筆同隊列請求（第一筆 `REJECTED`、第二筆 `QUEUED`、第一筆的重送沿用第一筆位置）。模擬 listener 在交易內取得隊列鎖並認領第二筆但不提交，同時 main 呼叫 `claimNextReady`，300 ms 後 listener 才提交。
- 在 `ba0696b` 的認領邏輯上失敗（main 認領了重送），修正後通過；測試耗時約 350 ms，表示 main 確實等到 listener 提交。
- 限制：測試裡的 listener 直接用修正後的加鎖步驟（`QUEUE_LOCK_SQL`），在 `ba0696b` 上比對時暫時補上這兩個常數才能編譯。這個測試驗證的是「遵守同一套加鎖流程的兩個認領者不會同時送出」。
- 修正後：`yarn test` 85 個、整合測試 15 個、`core/vault` 的 eslint、`yarn build main`、`yarn build listener` 都通過。

## 5. 環境變數與 migration

- 環境變數：新增 6 個，全部選填（見第 2 節）。dev／stg 要開始接 mock 或 Aegis 時再設定。
- 資料庫 migration：`1789000001000-CreateVaultTables`，新增 3 張表，不改既有資料表，不需要手動處理。app 啟動時自動執行（`migrationsRun: true`）。
  - 第二輪 review 在這支 migration 的 `VaultRequests` 加了 `queueOrder int NULL`。若有資料庫已經跑過舊版本，需要 revert 後重跑，或手動執行 `ALTER TABLE "VaultRequests" ADD COLUMN "queueOrder" int`。
- 前端：admin 例外佇列頁面另外做（codegen 要等這個 PR 部署到 dev）。

## 6. 待決定與後續

- [ ] PR #53 請 reviewer 重新檢查第 4 節四輪的修正。並行控制（advisory lock 與 READ COMMITTED 的快照時機）也請熟悉 PostgreSQL 的同事確認。
- [ ] 手動重送的位置：目前排在原請求後面還沒送出的請求之前；若希望排到隊列最後，改成 admin 重送時不沿用 `queueOrder`（自動重送仍沿用）。簽章、webhook 驗證、去重與 seq 規則要人逐行審（AI 開發評估的要求），建議找熟悉 Nest／TypeORM 的同事。
- [ ] **`TECHNICAL_RETRY`、`REQUEST_ABANDONED` 自動重送**：指南說這兩種「可以」用新的 referenceId 重送，目前是自動。如果希望 mint、burn 也要人確認，可以改成進例外佇列，讓 admin 按 `retryVaultRequest(newReference: true)`。
- [ ] **排隊粒度**：目前同一檔代幣的代幣異動全部依序。如果交割期間要同時對很多投資人分批 mint 而且太慢，可以改成依錢包排隊（一筆請求可能有多個錢包，要改成多個鍵）。
- [ ] **權限**：例外佇列暫用 `VIEW_WALLETS`／`MANAGE_WALLETS`，避免在 M1 改 `AdminAction` enum 與 migration。M11 權限時再決定是否新增專用權限。
- [ ] 401 目前當成可重試（Aegis 不說明原因，多半是我們的時鐘或設定），連續 20 次才進例外佇列。是否要更早告警？
- [ ] 門檻（輪詢間隔 5 分鐘、`TIMEOUT` 24 小時告警、每分鐘 60 次）都是常數，等 Aegis 提供審核 SLA 後再調。
- [ ] admin 例外佇列頁面（估算 2 人天）：列表、`aegisStage`、錯誤碼、重送與關閉按鈕。`QUEUED` 的請求只顯示「重試」「取消」，不要給「直接關閉」。
- [ ] 例外進佇列時目前只寫 log（`VaultRequestService` warn）。要不要寄信給 admin，M11 通知時一起做。
- 下一步：M3 公司 KYC 與冷錢包開戶，用 `createIntent` + `appendRequests` 實作發行方（客戶申請 + 4 個錢包）與機構投資人（客戶申請 + 託管錢包）開戶，並新增 `VaultClient`、`VaultWallet`。
