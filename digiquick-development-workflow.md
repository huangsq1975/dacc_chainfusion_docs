# DigiQuick 開發流程（AI 開發照此執行）

- 依據：`engineering-handbook` 的 [development-workflow.md](../engineering-handbook/development-workflow.md)、[services.md](../engineering-handbook/services.md)、[grafana.md](../engineering-handbook/grafana.md)（核對版本 `631c791`，2026-11-27）
- 適用 repo：`digiquick-api`、`digiquick-app`、`digiquick-admin`
- handbook 是權威來源；兩邊不一致時以 handbook 為準，並更新本文件。

## 1. 兩條版本線

三個 repo 同時維護 V1 與 V2，流程相同，只是分支與 tag 名稱多了版本線：

| | V1 | V2 |
| --- | --- | --- |
| 開發分支 | `v1/develop` | `v2/develop` |
| 發佈分支 | `v1/main` | `v2/main` |
| 版本 tag（app、admin） | `v1.x.y` | `v2.x.y` |
| 版本 tag（digiquick-api） | `api-v1.x.y`、`listener-v1.x.y` | `api-v2.x.y`、`listener-v2.x.y` |
| 映像 | `api`、`listener`、`app`、`admin` | `api-v2`、`listener-v2`、`app-v2`、`admin-v2` |
| 地端版本 | `o1.x.y`（api 為 `api-o1.x.y` 等） | 目前沒有 |

- 沒有特別指定時，新功能做在 **V2**（目前本機三個 repo 都在 `v2/develop`）。
- 正式環境目前跑 V1（Ethereum、Conflux 兩套，AWS 香港）。
- V1 修正的問題若 V2 也需要：把 `v1/develop` 合併進 `v2/develop`。
- V1 只打 `1.x.y`、V2 只打 `2.x.y`；打錯版本線的 tag 不會建出映像。

## 2. 日常開發

1. 從最新的版本線 `develop` 開分支：

   ```bash
   git fetch origin
   git switch -c feature/<簡短說明> origin/v2/develop
   ```

   前綴：新功能 `feature/`、修正 `fix/`、雜項 `chore/`。（現有分支名稱也常帶版本線，例如 `v2/fix/terms-service-provider`。）

2. 開 PR，**base 選同一條版本線的 `develop`**（例如 `v2/develop`）。
   - CI 只會建置映像確認能 build，不跑測試與 lint；CI 沒過的 PR 不合併。
   - 小修改找一位同事 review；影響資料庫、API 介面或跨服務的改動，找熟悉該模組的同事。
   - 新增或修改環境變數，要在 PR 說明列出（正式環境設定由有 prod 權限的同事手動更新）。

3. 合併前若分支落後 `develop` 或有衝突，先 rebase，等 CI 重新通過：

   ```bash
   git fetch origin
   git rebase origin/v2/develop
   git push --force-with-lease
   ```

   | 狀況 | 合併方式 |
   | --- | --- |
   | 3 個以內，且每個 commit 訊息都清楚 | Create a merge commit |
   | 超過 3 個，或有「wip」、「fix typo」這類零碎 commit | Squash and merge，訊息用 PR 標題 |

   合併後刪除分支；後續修改從最新的 `develop` 開新分支。

4. 合併後幾分鐘內 dev 自動更新，在 dev 驗證功能。

## 3. 發佈與上線

1. dev 驗證完成後開 PR：base `v2/main`、compare `v2/develop`，說明列出變更重點與建議版本號。
2. 這個 PR **一律 Create a merge commit**，不可 squash。
3. 在 `v2/main` 打 tag（api 要分別打 `api-` 與 `listener-` 前綴）：

   ```bash
   git fetch origin
   git tag -a v2.1.0 origin/v2/main -m "v2.1.0"
   git push origin v2.1.0
   ```

4. CI 建出該版本映像，stg 自動更新。
5. 上正式環境：把版本號與變更內容交給有 prod 權限的同事（目前是 Allen）。合併進 `main` 與上正式環境都由他執行。

## 4. 版本號

格式 `X.Y.Z`；增加前面的位數時，後面歸零。

| 位數 | 何時增加 |
| --- | --- |
| X | 需要手動處理步驟或不相容的變更（資料庫手動 migration、API 欄位移除） |
| Y | 向下相容的新功能（新增 API、新增頁面） |
| Z | 錯誤修正（修 bug、調整文字） |

已推送的 tag 不能移動或重打；有問題就修正後發下一個修訂號。

## 5. 環境與 log

| V2 環境 | 前台 | 後台 | API | Grafana Namespace |
| --- | --- | --- | --- | --- |
| dev | app.dqv2.dev.aegiscustody.com | admin.dqv2.dev.aegiscustody.com | api.dqv2.dev.aegiscustody.com | `dqv2-dev` |
| stg | app.dqv2.stg.aegiscustody.com | admin.dqv2.stg.aegiscustody.com | api.dqv2.stg.aegiscustody.com | `dqv2-stg` |

- V2 的 dev 與 stg 都接 Conflux eSpace testnet，暫時沿用 stg（Conflux）的合約；資料庫各自獨立。
- Grafana 的服務／Container 名稱：`dq-api`、`dq-app`、`dq-admin`、`dq-listener`。
- V1 環境網址見 handbook 的 services.md；正式環境的 log 不在 Grafana，找有 prod 權限的同事。

## 6. AI 開發時的規則

AI（Claude Code 等）在三個 DigiQuick repo 開發時，照上面流程，另外遵守：

1. **開始前**：在該 repo `git fetch origin`，確認版本線（預設 V2），從 `origin/v2/develop` 開 `feature/`、`fix/` 或 `chore/` 分支，不在 `develop`、`main` 上直接改。
2. **改完、commit 前**：本機跑 `yarn lint`，並跑 CI 會跑的 build（api：`yarn build main`、`yarn build listener`；app／admin：`yarn build`）。前端的 pre-commit hook 會跑 `eslint --max-warnings 0`，不可用 `--no-verify` 跳過。
3. **commit／push／開 PR 只在使用者要求時做**。PR 的 base 是同版本線的 `develop`；說明要列出：變更重點、新增或修改的環境變數、資料庫 migration（是否需要手動處理，影響版本號的 X）。
4. **跨 repo 的改動**（例如 api 加欄位、app／admin 跟著改）：每個 repo 各開一個 PR，在說明互相連結；api 改了 GraphQL schema 後，前端要跑 `yarn codegen`，不手改 `utils/hooks/types.ts`。
5. **AI 不做**：合併 PR、推到 `develop`／`main`、開 develop → main 的發佈 PR、打或移動 tag、上正式環境。這些由人執行，使用者明確要求時也要先確認版本線與版本號。
6. 落後 `develop` 時用 rebase + `git push --force-with-lease`，只對自己的功能分支做。
