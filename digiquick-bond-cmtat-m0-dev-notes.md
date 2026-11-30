# DigiQuick bond 冷錢包 CMTAT：M0 前置修正開發紀錄

- 日期：2026-11-30
- 依據：[開發功能與工時估算](digiquick-bond-cmtat-dev-estimate.html) 的 M0、[整體改動說明](digiquick-bond-cmtat-vault-changes.md) 第 5、9 節
- 流程：[DigiQuick 開發流程](digiquick-development-workflow.md)
- Repo：`digiquick-api`
- 分支：`v2/fix/m0-asset-auth-and-jest`（從 `origin/v2/develop` 開）
- Commit：`c25825c fix: check access in asset(id) and make jest resolve path aliases`
- PR：[digiquick-api#52](https://github.com/DigitalAssetClearingServiceLimited/digiquick-api/pull/52)，base `v2/develop`
- 狀態：PR 已開、CI 通過，等待 review 與合併

M0 估算 3 人天，兩項都已完成：

| 項目 | 估算 | 結果 |
| --- | --- | --- |
| 修 `asset(id)` 權限漏洞 | 1 | 完成 |
| 修好 jest 測試環境 | 2 | 完成 |

## 1. 修 `asset(id)` 權限漏洞

### 問題

`core/asset/resolvers/query.asset.ts` 的單筆查詢 `asset(id)` 只掛 `@ReadAuth()`，沒有檢查 `companyId`。只要登入，任何 customer 或 third party 都能用 ID 讀到其他公司的資產，包括審核紀錄、簽名和非公開文件。投資人加入後影響會更大，所以列為投資人功能上線前必須先修。

### 修正

新增 `core/asset/services/asset-access.ts` 的 `canViewAsset(payload, asset)`，`asset(id)` 讀出資產後呼叫它：

| 角色 | 可以讀的資產 |
| --- | --- |
| `ADMIN` | 全部（與原本相同） |
| `CUSTOMER` | `asset.companyId` 等於 JWT 的 `companyId` |
| `THIRD_PARTY` | 有指派給自己的 THIRD_PARTY 簽名（`asset.thirdPartySignature(payload.id)`） |

- 沒有 payload 時回 `PermissionError`，不查資料庫。
- 無權讀取時回 `Asset not found.`，與資產不存在相同，避免用 ID 探測其他公司的資產是否存在。
- 列表查詢 `assets` 原本就會把 customer 的 `companyId` 強制設成自己的公司，沒有改動。

## 2. 修好 jest 測試環境

### 問題

- `package.json` 的 jest 設定沒有 `moduleNameMapper`，不認得 `@@common/...`、`@@asset/...` 等路徑別名。程式碼幾乎都用別名 import，所以任何引用 `core/` 的測試都無法執行。
- `roots` 只有 `apps/`，放在 `core/`、`common/` 的測試不會被找到。
- `apps/main/test/app.e2e-spec.ts` 與 `jest-e2e.json` 是 Nest 產生的範本，引用不存在的 `MainModule`，也沒有任何指令會執行。

### 修正

- jest 加上 `moduleNameMapper`，對應 `tsconfig.json` 的全部 `paths`。之後在 `tsconfig.json` 新增別名（例如 M1 的 `@@vault/*`）時，jest 設定也要一起加。
- `roots` 加上 `common/`、`core/`。測試檔一樣用 `*.spec.ts` 命名。
- 刪除無法執行的 e2e 範本。
- 新增 `apps/main/test/query-asset.spec.ts`，作為 `apps/main/test` 的第一個單元測試，共 7 個案例：admin 可讀、customer 讀自己公司、customer 讀他公司回 not found、被指派的 third party 可讀、未指派的 third party 回 not found、資產不存在、沒有 payload。

執行方式：

```bash
cd digiquick-api
yarn test                                      # 全部
yarn test apps/main/test/query-asset.spec.ts   # 單一檔案
```

## 3. 驗證

| 項目 | 結果 |
| --- | --- |
| `yarn test` | 2 suites、12 tests 全過（新測試 7 個，既有 listener 測試 5 個） |
| 新測試對舊程式 | 換回舊的 `query.asset.ts` 執行，跨公司讀取、未指派的 third party、沒有 payload 這 3 個案例失敗，確認測試抓得到漏洞 |
| `yarn build main`、`yarn build listener` | 成功 |
| eslint、prettier | 通過 |
| PR CI（`api / build`、`listener / build`） | 通過 |

限制：本機只有 Node 26（CI 用 Node 16），安裝套件時用了 `--ignore-scripts`，沒有建置原生套件，也沒有實際啟動 server 或連資料庫。CI 只做 build，不跑測試。

## 4. 環境變數與 migration

- 環境變數：無
- 資料庫 migration：無
- 前端：無需改動。customer 原本就只會查自己公司的資產。

## 5. 待決定與後續

- [ ] PR #52 指定 reviewer（權限改動，找熟悉 account／asset 模組的同事），review 後合併；合併後在 dqv2 dev 驗證：customer 只能讀到自己公司的資產。
- [ ] admin 讀單筆資產仍不檢查 `AdminAction.VIEW_ASSETS`（列表查詢有檢查），是否要收緊待決定。
- [ ] 其他只掛 `@ReadAuth()` 的查詢尚未檢查是否有類似問題：`query.customer.ts`、`query.third-party.ts`（2 個）、`query.application.ts`、`query.destination-address.ts`、`query.company-destination-address.ts`（2 個）、`query.company-asset-type.ts`、`query.company.ts`。建議排進 M11 權限一起處理。
- 下一步：M1 冷錢包基礎元件（API client、請求與意圖模型、webhook、對帳 cron 等），在 mock server 上開發，單元測試沿用本次修好的 jest。
