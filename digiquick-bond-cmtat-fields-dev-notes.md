# DigiQuick bond 冷錢包 CMTAT：bond 欄位對齊 CMTAT 開發紀錄

- 日期：2026-12-15
- 依據：[冷錢包 CMTAT 改動說明](digiquick-bond-cmtat-vault-changes.md) 第 7.2 節（部署九個欄位）、第 8 節（`BondAssetDb`）
- 流程：[DigiQuick 開發流程](digiquick-development-workflow.md)
- Repo 與分支：
  - `digiquick-api`、`digiquick-app`、`digiquick-admin`：`v2/feature/bond-cmtat-fields`，都從 `origin/v2/develop` 開（api `7833dae`，含入金申報 #67；app `b96d00c`；admin `bc72088`）
  - `dacc_chainfusion_docs`：`docs/bond-cmtat-fields`，從 `origin/main` `6c0f5b0` 開
- Commit：api `70fbc6d`、app `c50b19c`、admin `f34e2ef`（訊息都是 `feat: align bond fields with CMTAT, drop the other term-sheet fields (…)`）；docs `847b7d5`
- PR：[digiquick-api#68](https://github.com/DigitalAssetClearingServiceLimited/digiquick-api/pull/68)、[digiquick-app#141](https://github.com/DigitalAssetClearingServiceLimited/digiquick-app/pull/141)、[digiquick-admin#134](https://github.com/DigitalAssetClearingServiceLimited/digiquick-admin/pull/134)（base `v2/develop`，說明互相連結）；[dacc_chainfusion_docs#13](https://github.com/huangsq1975/dacc_chainfusion_docs/pull/13)（base `main`）
- 狀態：PR 已開，等待 review；尚未合併

## 0. 決定

需求：「DigiQuick 發行 bond 的欄位要和 CMTAT 對齊，把多餘的刪除。」

背景：Aegis 冷錢包 API 只收 CMTAT 3.0.0 Allowlist 版的九個部署欄位（`name`、`symbol`、`decimals`、`tokenId`、`termsName`、`termsDocumentId`、`information`，加上 `referenceId`、`walletId`），存續期間也只有 `SET_NAME`、`SET_SYMBOL`、`SET_TOKEN_ID`、`SET_TERMS`、`SET_INFORMATION`。沒有 CMTAT Debt 模組，利率、到期日、擔保人、評等等都無法上鏈。bond 除了部署欄位，還有 35 個條款欄位（M4 之前的 TokenFactory bond 就有）。

使用者選擇：

| 問題 | 選項 | 選擇 |
| --- | --- | --- |
| 「多餘」的範圍 | ① 留 CMTAT 欄位＋系統邏輯會讀的欄位，其餘刪除；② 改成 CMTAT Debt 模組的欄位名稱，刪除沒有對應的；③ 只從冷錢包 bond 的表單拿掉，DB 與 GraphQL 不動 | ① |
| 既有資料 | 刪欄位（資料一併刪除）；或只從 GraphQL 與畫面移除、欄位留著 | 刪欄位 |

**保留**：

| 欄位 | 為什麼 |
| --- | --- |
| CMTAT 部署欄位：`tokenName`、`tokenSymbol`、`decimals`、`tokenIdentifier`、`termsName`、`termsFileId`、`termsDocumentId`、`onChainInformation` | 部署 body |
| `isin` | M11 通知範本 |
| `issueSize`、`issueSizeCurrency` | 付款幣別在 `Offering.currency` 沒有時的後備（`lifecycle.repo.ts`）；認購條款頁對照 |
| `repaymentDate` | M10 到期日（到期判斷、贖回） |
| `recordDate` | M9 名冊、M10 付息 |

**刪除（31 個）**：`figi`、`issuer`、`guarantor`、`securityProvider`、`useOfProceeds`、`ranking`、`issueDate`、`tenor`、`creditRatingFitch`、`creditRatingMoodys`、`creditRatingSAndP`、`minDenomination`、`fixedInterestRate`、`variableInterestRateReferenceRate`、`variableInterestRateMargin`、`variableInterestRateReferenceTime`、`paymentDates`、`dayCount`、`businessDayConvention`、`repaymentPrice`、`governingLawAndJurisdiction`、`trusteeFiscalAgent`、`transferAgentAndRegistrar`、`pricingDate`、`interestCommencementDate`、`issuePrice`、`earlyRedemption`、`placementAgent`、`legalAdvisor`、`blockchain`、`secondaryMarketTrading`。這些內容以條款 PDF 為準。

需求以外加的：`BondOffering` 新增 `termsName`、`onChainInformation`。刪除後投資人頁只剩發行量與到期日，這兩個欄位本來就公開在鏈上，補上讓投資人看得到產品說明。

## 1. digiquick-api

### 資料（migration `1789000016000-DropNonCmtatBondFields`）

- 一個 `ALTER TABLE "BondAssets"` 刪除 31 個欄位，資料一併刪除，包括舊的 TokenFactory bond
- `down()` 用原本的型別（`varchar`、`date`、`decimal`）把欄位加回來，值為空；刪除的資料無法還原
- 已確認沒有其他 migration、view、trigger 用到這些欄位（其他 migration 只在註解出現 issuer 等字）
- 註冊在 `database/migrations.ts`

### 程式

- `database/entities/bond-asset.ts`、`core/asset/models/bond-asset.ts`（建構子只留 `issueSize`、`repaymentDate`，其他在 `issuance`）
- `core/asset/repositories/bond-asset.repo.ts`、`core/asset/services/create-bond-asset.ts`、`core/asset/resolvers/mutation.create-bond-asset.ts`、`core/asset/resolvers/field.bond-asset.ts`、`core/asset/dto/bond-asset.ts`
- 簽署內容（`signingContent`）改成：ISIN、Token ID、Decimals、Terms Name、On-chain Information、Issue Size、Issue Size Currency、Maturity Date、Record Date
- IPFS metadata（`getBaseMetadataAttributes`，只有 TokenFactory bond 用）改成：ISIN、Issue Size、Issue Size Currency、Maturity Date
- `core/offering/dto/offering.ts`、`core/offering/services/offering-view-service.ts`：`BondOffering` 刪除 27 個欄位、加 `termsName`、`onChainInformation`；不再用到的 `str` helper 刪除
- `repaymentDate` 的 GraphQL 說明加上「Maturity date」

### GraphQL（`api.graphql` 只改這三個型別）

- `BondAsset`、`CreateBondInput`：刪除 31 個欄位
- `BondOffering`：刪除 27 個欄位，加 `termsName`、`onChainInformation`
- 本機啟動 main 產生的 `api.graphql` 有約 3,400 行排序差異（`49335f5` 曾為同樣原因還原），所以從原檔只改這三個型別，並用 script 逐一核對跟產出的欄位一致。原檔的 `CreateBondInput` 本來就少 `tokenReceiverId`（既有落差，不是這次造成），沒有一起補

### 環境變數

沒有新增或修改。

## 2. 前端

### digiquick-app

- `configs/bondMetadataConfigs.tsx`：只留 Issue Size、Maturity Date（原「Maturity: Repayment Date」）與三份文件上傳（Information Memorandum、Trust Deed / Fiscal Agency Agreement、Deed of Covenant）；`CreditController`、`nullableFloatNumberValidation` 不再使用
- `pages/bond/new.tsx`：送出的 input 只留保留的欄位；`repaymentDate` 空字串送 `null`；說明文字改成「發行量與到期日用於認購與贖回，其他條款放在條款文件」
- `components/Bond/BondTable.tsx`：Issuer 欄改成 ISIN（列表是發行方自己的 bond，Issuer 欄多餘）、刪除 Issue Date、Maturity 欄名改為 Maturity Date
- `components/Bond/BondDetailBtn.tsx`：只留 Issue Size、Maturity Date
- `components/Bond/OfferingTermsBtn.tsx`：刪除最低面額、發行價兩行
- `components/Offering/OfferingDetailBtn.tsx`（投資人）：顯示到期日、發行量、條款名稱、上鏈產品說明，取代利率、付息日、計息方式等
- `utils/hooks/fragments.ts`：`BondAssetFragment`、`BondOfferingFragment`

### digiquick-admin

- `components/Bond/BondDetailBtn.tsx`：只留 Issue Size、Maturity Date；`Tooltip` 不再使用
- `utils/hooks/fragments.ts`：`BondAssetFragment`

### types.ts

兩個前端都對本機 API 跑 `graphql-codegen`（暫時的設定檔指向 `http://localhost:4199/graphql`，沒有 commit），再跑 prettier。只採用 `BondAsset`、`BondOffering`、`CreateBondInput` 三個型別的變更；scalar 註解、`possibleTypes.ts` 等因為 schema 順序不同而變動的部分沒有放進來，同 M9、M10。

## 3. 驗證

| 項目 | 結果 |
| --- | --- |
| api `tsc --noEmit`（Node 16） | 通過 |
| api `yarn lint` | 通過。`yarn lint` 的範圍是 `{src,apps,libs,test}`，不含 `core/`，所以另外對改動的檔案跑 eslint：43 個 warning，改動前後相同（都是測試裡的 non-null assertion 等既有 warning） |
| api `yarn build main`、`yarn build listener` | 通過 |
| api `yarn test`（Node 18，含整合測試） | 44 個 suite、496 個測試全部通過 |
| 本機啟動 main | `DropNonCmtatBondFields1789000016000` 執行成功，schema 確認三個型別的變更 |
| app、admin `eslint --max-warnings 0`、prettier、`yarn build` | 通過；commit 時 husky pre-commit（lint-staged）也通過 |

測試調整：

- 測試的 bond 資料（`core/offering/test/bond-fixture.ts`、`offering.integration.spec.ts`、`cmtat-setup.integration.spec.ts`、`bond-vault-review.integration.spec.ts`）刪除 31 個欄位
- `offering.integration.spec.ts`：投資人看到的欄位改為檢查 `repaymentDate`、`termsName`、`onChainInformation`（原本檢查 `minDenomination`）
- 依步數撤銷 migration 的測試多撤一步：settlement 撤 7 步、cmtat-setup 先撤 3 步並確認 `DropNonCmtatBondFields1789000016000` 已撤銷。用迴圈撤到指定 migration 的測試（offering、sign-up、file-ownership）不用改

本機環境：

- Postgres 用本機的 `dq-postgres` container（`postgres:13`）。整合測試用新建的 12 個 `digiquick_cf_*_it`，啟動 main 用 `digiquick_cf_local`，用完都已刪除；沒有動到 `digiquick` 和既有的 `*_it`
- mockserver 用 `../mockserver` 當時的分支 `feature/chain-conflux-testnet`
- main 用 `NODE_ENV=staging PORT=4199` 加暫存資料庫的 env 啟動（dotenv 不覆蓋已設的變數），`NODE_ENV` 不是 `development` 時才會寫出 `api.graphql`
- 第一次在空資料庫啟動 main 時，會建立 super admin 並寄通知信；Mailgun 回 401，信沒有寄出，未處理的錯誤讓程序結束。第二次啟動 admin 已存在，不再寄信，正常完成 codegen

## 4. 上線

- **不相容變更，版本號升 X**：API 移除欄位（`BondAsset`、`CreateBondInput`、`BondOffering`）
- migration 在 main 啟動時自動執行，沒有手動步驟；刪除的資料無法還原，**prod 執行前建議先備份 `BondAssets`**
- 合併順序：api #68 先合併並部署到 dev，app #141、admin #134 再合併（dev API 的舊 schema 沒有 `BondOffering.termsName` 等欄位，新 schema 也不再接受被刪除的欄位）
- 沒有新的環境變數

## 5. 待決定與後續

- [ ] 舊的 TokenFactory bond 的條款欄位資料會被刪除。如果正式環境有需要留存的資料，執行 migration 前要先匯出
- [ ] 第二階段若要系統計息（付息日、計息方式結構化），要重新加欄位；可考慮直接採用 CMTAT Debt 模組的欄位名稱（`interestRate`、`maturityDate`、`dayCountConvention`、`couponFrequency` 等），即使 Aegis 不上鏈
- [ ] `api.graphql` 原檔與程式已有其他落差（例如 `CreateBondInput.tokenReceiverId`、其他資產類別的 input），需要時另外整理
- [x] 改動說明第 9 節前端的欄位清單已更新：app 表單實際在 `pages/bond/new.tsx`（`BondAddBtn.tsx` 只連過去），列出對齊後的欄位；admin 加一條 bond 詳情只顯示對齊後的欄位

## 6. 過程中的問題

- 本機 git 沒有設定作者，第一次 commit 失敗，但後面的 push 已執行，api 分支先以 `v2/develop` 的內容推上去；admin 因為 `git add` 給了不存在的 `configs` 目錄，同樣先推了空分支。之後都以 `huangsq <huangsq04@gmail.com>`（跟之前的 commit 相同，只在 commit 指令上指定，沒有改 git config）重新 commit 並 push，現在分支上都是正確的 commit
- `gh pr edit` 因為 GitHub Projects (classic) 停用的錯誤失敗，PR 說明的互相連結改用 REST API（`PATCH /repos/{owner}/{repo}/pulls/{n}`）更新
- 文件那行一開始改在 `docs/security-sfc-readiness-review` 的工作區，之後移到 `docs/bond-cmtat-fields` 開 PR #13；`docs/security-sfc-readiness-review` 已切回並保持乾淨
