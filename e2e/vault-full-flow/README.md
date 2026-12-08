# 冷錢包債券完整流程端到端測試

在本機啟動 mockserver、digiquick-api 的 main 與 listener，用 GraphQL 從開戶一路跑到贖回。使用實作串接指南 v0.11 的 mockserver 和 digiquick-api；兩者都使用 v0.7 時也能跑。

```bash
cd dacc_chainfusion_docs/e2e/vault-full-flow
./run.sh                 # 建置 main、listener，重建測試資料庫，跑完整流程，結束後停掉所有行程
./run.sh --no-build      # 沿用上一次的建置（只改了 mockserver 或本目錄的腳本時）
./run.sh --keep-running  # 跑完不停，方便接著用 admin、app 或 GraphQL 查看資料（啟動途中失敗時仍會停掉）
```

債券參數可用 `E2E_BOND_PROFILE` 選擇：`e2e`（預設，USD 1,000,000、5%、30 天）或 `hk-green-2023`（依香港特區政府 2023 年首批代幣化綠色債券的條款：HKD 800,000,000、4.05%、一年期；名稱與發行人標為測試資料）。mockserver 開啟上鏈模式時（`MOCK_CHAIN_MODE=conflux-testnet` 與 `MOCK_CHAIN_PRIVATE_KEY`，見 mockserver README），CMTAT 的交易會真的送到 Conflux eSpace testnet；這兩個變數從 `run.sh` 的環境直接傳給 mockserver。測試結果見 [`digiquick-e2e-hk-green-bond-test-report.html`](../../digiquick-e2e-hk-green-bond-test-report.html)。

```bash
E2E_BOND_PROFILE=hk-green-2023 ./run.sh
set -a; . ../../../mockserver/.env.chain; set +a; E2E_BOND_PROFILE=hk-green-2023 ./run.sh --no-build   # 上鏈模式
```

全部通過時印出 `17/17 steps passed`，結束碼為 0；任何一步失敗就停在那一步，結束碼為 1。建置約 3 分鐘，流程本身約 35 秒。

## 跑了什麼

每一步都以實際操作的人呼叫 GraphQL（發行方、三位投資人、兩位 admin）。腳本主要讀資料庫來等非同步步驟完成。入金由 mockserver 的 `/mock/deposits` 模擬偵測（不驗簽的控制端點，等同 Aegis 偵測到鏈上入金並發 `DEPOSIT_DETECTED`）。直接改資料的只有三處：第 1 步設定兩位 admin 的密碼並清掉「要改密碼」的旗標（`Accounts.password`、`shouldChangePassword`），第 9a 步把本債券名冊紀錄的時間往前移一天（名冊表有 insert only 觸發器，只在同一個交易裡暫停後立即恢復），第 10 步把到期日改成今天。

| # | 步驟 | 送到 mockserver 的請求 |
|---|---|---|
| 1 | 兩位 admin 登入（super admin，加上新增的第二位） | — |
| 2 | 發行方、兩位機構投資人註冊，用驗證信的連結驗證 email | — |
| 3 | KYC 審核、投資人資格審核 → 冷錢包開戶 | `client-requests` × 3、`wallets` × 6 |
| 3a | 入金申報：CFX 入 maker、投資人託管錢包 → 自動申報；入發行持有錢包兩筆 → admin 申報一筆、忽略一筆；比對 `vaultGasBalances` | `/mock/deposits` × 4、`deposit-declarations` × 3 |
| 3b | 外部地址：發行方登記被拒；投資人 B 登記 → admin 核准 → 冷錢包登記並加入託管錢包的提領白名單 → ACTIVE；投資人 A 登記冷錢包地址被拒、撤回一筆、被拒一筆、核准後由 admin 停用一筆 | `whitelisted-wallets` × 2、`wallets/{id}/whitelisted-wallets` × 2 |
| 4 | admin 設定費率 → 發行方建立債券並上傳條款 PDF → 兩位 admin 核准 → 發行方鎖定費用並確認 | — |
| 5 | CMTAT 合約設定，直到 READY（v0.11：`ALLOWLIST` 給 custodian） | 條款上傳、`deployments`、`GRANT_ROLE` × 6 |
| 6 | 發行方設定募集條款並排程 → 排程開放 → 兩位投資人認購 → 發行方提前截止 | — |
| 7 | 發行方配售並送審 → admin 核准 | `BATCH_SET_ALLOWLIST`（v0.11 由 custodian 簽署） |
| 8 | admin 確認兩筆款項 → 交割發行，債券 ISSUED | `BATCH_MINT` |
| 8a | 入金申報：外部轉入本債券的 CMTAT 代幣 → 等 admin 決定 → admin 忽略，名冊與帳本不變 | `/mock/deposits` × 1 |
| 9 | 投資人 A 轉讓給 B（`e2e` 100 單位；`hk-green-2023` 10,000,000 單位）→ admin 核准 | `BURN_AND_MINT` |
| 9a | 票息：以昨天為記錄日拍持有人快照（今天被拒）→ admin 依快照記錄票息（面額 × 利率，少給一位、未來付款日、重複記錄都被拒）→ 兩位投資人各只看到自己的一行 | — |
| 9b | 轉讓給尚未在 allowlist 上的投資人：投資人 C 註冊（未 KYC 時 B 對 C 的轉讓申請被拒）→ KYC、資格審核、冷錢包開戶（不認購）→ B 轉讓給 C → admin 核准 → 先 `SET_ALLOWLIST` 再 `BURN_AND_MINT`；對照第 9 步沒有 allowlist 階段 | `client-requests`、`wallets`、`SET_ALLOWLIST`、`BURN_AND_MINT` |
| 10 | 到期日改成今天 → listener 排程把債券轉成 MATURED | — |
| 11 | admin 確認每位持有人的本金付款 → 贖回，債券 REDEEMED | `BATCH_BURN` |
| 12 | admin 對帳，持有人名冊與 mockserver 的帳本一致 | 持有人、代幣查詢 |

第 8、8a、9、9b、11 步會比對 DigiQuick 的持有人名冊與 mockserver 的餘額，第 11 步確認 mockserver 的總量歸零。最後列出每種請求的數量、狀態，以及還沒處理的例外。

## 需要的環境

| 項目 | 說明 |
|---|---|
| 目錄 | 預設與本 repo 同層的 `digiquick-api`、`mockserver`（CLAUDE.md 的 workspace 結構），可用 `DQ_API_DIR`、`MOCKSERVER_DIR` 指定 |
| Node | 16（digiquick-api）與 18 以上（mockserver）。預設從 `~/.nvm/versions/node/` 找，可用 `NODE16_BIN`、`NODE18_BIN` 指定 bin 目錄 |
| digiquick-api | 已 `yarn install`，並有 `.env.main.local`（API README 的本機設定）。腳本用 dotenv 解析（`read-env.js`，跟 app 相同，值不會被當成 shell 執行），取資料庫連線等設定，外部服務一律覆寫掉 |
| Postgres | `.env.main.local` 的 `DATABASE_HOST` 必須為 `127.0.0.1`、`::1` 或 `localhost`，帳號要能建立、刪除資料庫 |
| mockserver | 從 mockserver 目錄執行 `npm run keys` 產生 `keys/dq-public.pem` 和 `keys/dq-private.pem` |
| 連接埠 | main `4300`、mockserver `4310`，可用 `MAIN_PORT`、`MOCK_PORT` 指定；被占用時直接停止 |

**會刪除並重建本機測試資料庫 `digiquick_e2e_full`**。自訂 `E2E_DB` 時，名稱須以 `digiquick_e2e_` 開頭，只能使用小寫英文字母、數字和底線，最長 63 字元，並且要與 `.env.main.local` 的 `DATABASE_NAME` 不同。測試後保留資料庫供查閱，下次執行時重建。

測什麼程式碼由各 repo 目前 checkout 的分支決定，建置時會印出 digiquick-api 的分支與 commit。

## 不會對外送出的東西

| 項目 | 做法 |
|---|---|
| Email | `no-mail.js` 在 main、listener 啟動時預載，取代 mailgun-js；信件不寄出，寫到 `logs/mail.jsonl`，第 2 步從中取得驗證連結 |
| 價格、IPFS | CoinMarketCap、Pinata 的金鑰覆寫成無效值；兩個費用排程設成一年跑一次 |
| 冷錢包 | 只連本機 mockserver（`AEGIS_VAULT_API_BASE_URL`），用測試金鑰簽章 |

listener 仍會照 `.env.main.local` 讀鏈上資料（舊 TokenFactory 流程的 `TransactionTask`），log 裡的 `no matching function` 錯誤與本流程無關。

## 產出

都在 `E2E_WORK_DIR`（預設 `${TMPDIR:-/tmp}/dq-e2e-vault-full-flow`）：

| 檔案 | 內容 |
|---|---|
| `logs/flow.log` | 每一步的 PASS／FAIL 與摘要 |
| `logs/main.log`、`logs/listener.log`、`logs/mock.log` | 三個行程的 log（main 是 development 模式，含所有 SQL） |
| `logs/mail.jsonl` | 攔截到的信件 |
| `build/` | 建置好的 main、listener，`--no-build` 時沿用 |
| `disk/run.*` | 每次執行各自使用的檔案上傳目錄 |
| `state.json` | 這次建立的公司、債券等 ID |

建置在 digiquick-api 的 `dist/` 進行，完成後複製到 `build/`。原本沒有 `dist/` 的話會再刪掉，不會在 repo 留下檔案。`api.graphql` 不會變動（development 模式只在記憶體產生 schema）。

## 這個測試的範圍

- **依據 v0.11。** maker 持有 `MINTER`、`BURNER`，custodian 持有 `ALLOWLIST`、`PAUSER`、`ENFORCER`、`ERC20ENFORCER`。第 5 步的角色摘要會印出實際分工；用 v0.7 的程式碼跑時 `ALLOWLIST` 是 maker。
- **沒有涵蓋**：
  - 提領（§7.4）：DigiQuick 尚未實作（外部地址開發計畫的 B 期）。
  - 入金被 Aegis 拒絕或隔離（`REJECTED`、`QUARANTINED`）：申報的 referenceId 由 DigiQuick 產生，無法帶 mockserver 的標記觸發，在 digiquick-api 的整合測試裡。
  - Aegis 拒絕、`TECHNICAL_RETRY`、結果不明等異常情況，這些在 digiquick-api 的 mockserver 整合測試裡。
  - 前台、後台畫面。
- **mockserver 的限制**：自動核准；預設沒有真的鏈（上鏈模式只上 CMTAT，入金與錢包仍為模擬）。gas 不足、代理改寫 request target、入口的 413／429 mockserver 有模擬，但本流程不觸發（在 digiquick-api 的整合測試裡）。通過不代表能通過 Dev 聯測。

## 檔案

| 檔案 | 用途 |
|---|---|
| `run.sh` | 檢查環境、建置、重建資料庫、啟動三個行程、執行流程、收尾 |
| `flow.js` | 12 個步驟 |
| `lib.js` | GraphQL session（每個角色一組 cookie，依名稱合併）、上傳、資料庫查詢、等待與結果輸出 |
| `no-mail.js` | mailgun-js 的替身 |
| `read-env.js` | 用 dotenv 把 `.env.main.local` 轉成 shell 的 `export` |

新增步驟時，以 `step('說明', async () => { … })` 包起來，回傳的字串會印在 PASS 後面。非同步的結果用 `until('說明', async () => 條件)` 等待，逾時就算失敗。
