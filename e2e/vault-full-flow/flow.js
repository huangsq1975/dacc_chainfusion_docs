// Full flow, cold-wallet bond (guide v0.11 on the mockserver; also runs on v0.7): sign-up → KYC → vault onboarding →
// bond review → CMTAT setup → offering → allocation (allowlist) → payment → mint → transfer →
// maturity → redemption burn → reconciliation. Every step goes through GraphQL as the person
// who does it in the product; the DB is read to wait for asynchronous steps.
const assert = require('node:assert/strict');
const L = require('./lib');
const { gql, sql, step, until, state, save } = L;

const PW = 'E2e-Passw0rd!';
const RUN = state.run ?? (state.run = String(Date.now()).slice(-6));
save();

/**
 * 債券參數組（E2E_BOND_PROFILE）。預設 e2e 為原本的測試債券。
 * hk-green-2023 依香港特區政府 2023 年 2 月首批代幣化綠色債券的公開條款：HK$8 億、一年期、票面利率 4.05%、港元計價。
 * 名稱與發行人都標成測試資料，不冒用實際發行人；ISIN 為測試用編號。
 */
const PROFILES = {
  e2e: {
    issuerName: `Issuer ${RUN}`, tokenName: `E2E Note ${RUN}`, tokenSymbol: `E2E${RUN}`, tokenIdentifier: `E2E-NOTE-${RUN}`,
    termsName: 'E2E Note Terms', onChainInformation: 'End-to-end test note', isinBody: `XS${RUN}000`,
    currency: 'USD', issueSize: '1000000', unitNominal: '1', couponPercent: '5', tenorDays: 30,
    minSubscriptionUnits: '100', subscriptions: ['600000', '400000'], transferUnits: '100',
  },
  'hk-green-2023': {
    issuerName: `E2E Test Issuer ${RUN} (HKSAR green bond profile)`,
    tokenName: `TEST HK Tokenised Green Bond ${RUN}`, tokenSymbol: `TGB${RUN}`, tokenIdentifier: `TEST-HKGB-2023-${RUN}`,
    termsName: 'Test Tokenised Green Bond Terms (HK 2023 profile)',
    onChainInformation: 'TEST ONLY - parameters modelled on the HK$800m one-year 4.05% tokenised green bond (Feb 2023); not a real security',
    isinBody: `HK${RUN}000`,
    currency: 'HKD', issueSize: '800000000', unitNominal: '1', couponPercent: '4.05', tenorDays: 365,
    minSubscriptionUnits: '100000', subscriptions: ['500000000', '300000000'], transferUnits: '10000000',
  },
};
const PROFILE_NAME = process.env.E2E_BOND_PROFILE || 'e2e';
const P = PROFILES[PROFILE_NAME];
if (!P) throw new Error(`unknown E2E_BOND_PROFILE ${PROFILE_NAME}; one of ${Object.keys(PROFILES).join(', ')}`);
console.log(`bond profile: ${PROFILE_NAME} (${P.tokenName}, ${P.issueSize} ${P.currency}, ${P.couponPercent}%, ${P.tenorDays} days)`);

const signInAdmin = (who, email) =>
  gql(who, `mutation($e:String!,$p:String!){ signInAdmin(email:$e, password:$p){ __typename } }`, { e: email, p: PW });
const signInCustomer = (who, email) =>
  gql(who, `mutation($e:String!,$p:String!){ signInCustomer(email:$e, password:$p){ __typename } }`, { e: email, p: PW });

async function signUp(who, kind, companyId, name, email) {
  const r = await gql(who, `mutation($i:SignUpArgs!){ signUp(input:$i){ __typename ... on Company { id } } }`, {
    i: {
      kind, assetTypeIds: ['BOND'], companyId, companyName: name,
      incorporationNo: `INC-${companyId}`, companyRegisteredCountry: 'HK',
      companyRegisteredAddress: '1 Test Road', companyBusinessAddress: '1 Test Road',
      companyOfficePhoneNumber: '+85212345678', userFirstName: 'E2E', userLastName: name,
      userPosition: 'Director', companyEmail: email, password: PW,
    },
  });
  if (r.signUp.__typename !== 'Company') throw new Error(r.signUp.__typename);
  // verification link from the captured mail
  const mail = await until(`verification mail to ${email}`, async () =>
    L.mails().reverse().find((m) => [].concat(m.to ?? []).some((t) => String(t).includes(email)) && /token=/.test(m.html ?? '')));
  const token = decodeURIComponent(/token=([^"&<\s]+)/.exec(mail.html)[1]);
  const v = await gql('anon', `mutation($t:String!){ verifyEmail(token:$t){ __typename } }`, { t: token });
  if (v.verifyEmail.__typename !== 'Success') throw new Error(v.verifyEmail.__typename);
  return r.signUp.id;
}

const onboarded = (companyId) =>
  until(`vault onboarding of ${companyId}`, async () => {
    const [c] = await sql(`SELECT "vaultOnboardingStatus" s FROM "Companies" WHERE id=$1`, [companyId]);
    if (c?.s === 'FAILED') throw new Error('onboarding FAILED');
    return c?.s === 'COMPLETED' && c.s;
  });


const today = (days) => new Date(Date.now() + days * 864e5 + 8 * 3600e3).toISOString().slice(0, 10);
/** a valid ISIN from 11 characters (Luhn check digit) */
const isin = (body) => {
  const digits = body.split('').map((c) => (/[A-Z]/.test(c) ? String(c.charCodeAt(0) - 55) : c)).join('');
  for (let d = 0; d < 10; d++) {
    const all = digits + d; let sum = 0;
    for (let i = 0; i < all.length; i++) { let x = Number(all[all.length - 1 - i]); if (i % 2 === 1) { x *= 2; if (x > 9) x -= 9; } sum += x; }
    if (sum % 10 === 0) return body + d;
  }
};


const tokenOf = (ms, id) => (ms.tokens ?? {})[id];
const holdersOf = (ms, id) => { const t = tokenOf(ms, id); if (!t) return []; const h = t.holders; return Array.isArray(h) ? h : Object.entries(h ?? {}).map(([k, v]) => ({ key: k, ...v })); };
const compareHoldings = async (mock, expectedEmpty = false) => {
  const id = state.cmtatTokenId;
  assert.ok(tokenOf(mock, id), `token ${id} is not in the mock state`);
  const rows = await sql(
    `SELECT "walletId", SUM(units)::text AS units FROM "RegisterEntries"
     WHERE "assetId"=$1 GROUP BY 1 HAVING SUM(units)<>0`, [state.bond]);
  assert.ok(rows.every((row) => row.walletId), 'register has a nonzero holding without a walletId');
  const register = rows.map((row) => `w:${row.walletId}=${row.units}`).sort();
  const mockBalances = holdersOf(mock, id)
    .filter((holder) => BigInt(holder.balance ?? 0) !== 0n)
    .map((holder) => `${holder.key ?? `w:${holder.walletId}`}=${holder.balance}`).sort();
  assert.deepEqual(register, mockBalances, 'register and mock wallet balances differ');
  assert.equal(register.length === 0, expectedEmpty, 'unexpected nonzero holding count');
  return register.join(' ') || 'all zero';
};
const allowlisted = (ms, id) => holdersOf(ms, id).filter((h) => h.allowlisted).length;

async function main() {
  // ------------------------------------------------------------------ 1. admins
  await step('1 兩位後台管理員登入（super admin＋新增一位）', async () => {
    await L.setPassword('super@e2e.test', PW);
    await sql(`UPDATE "Accounts" SET "shouldChangePassword"=false WHERE email='super@e2e.test'`);
    await signInAdmin('adminA', 'super@e2e.test');
    if (!state.adminB) {
      const [perm] = await sql(`SELECT id FROM "Permissions" WHERE name='Super Admin'`);
      await gql('adminA', `mutation($i:AdminInput!){ addAdminAccount(input:$i){ __typename } }`, {
        i: { email: 'second@e2e.test', name: 'Second Admin', permissionId: String(perm.id) },
      });
      state.adminB = 'second@e2e.test'; save();
    }
    await L.setPassword('second@e2e.test', PW);
    await sql(`UPDATE "Admins" SET "shouldChangePassword"=false WHERE id IN (SELECT id FROM "Accounts" WHERE email='second@e2e.test')`).catch(() => {});
    await sql(`UPDATE "Accounts" SET "shouldChangePassword"=false WHERE email IN ('super@e2e.test','second@e2e.test')`);
    await signInAdmin('adminB', 'second@e2e.test');
  });

  // ------------------------------------------------------------------ 2. sign-ups
  await step('2 發行方、兩位投資人註冊並驗證 email', async () => {
    if (!state.issuer) { state.issuer = await signUp('issuer', 'ISSUER', `ISS${RUN}`, `Issuer ${RUN}`, `issuer${RUN}@e2e.test`); save(); }
    if (!state.inv1) { state.inv1 = await signUp('inv1', 'INVESTOR', `INVA${RUN}`, `Investor A ${RUN}`, `inva${RUN}@e2e.test`); save(); }
    if (!state.inv2) { state.inv2 = await signUp('inv2', 'INVESTOR', `INVB${RUN}`, `Investor B ${RUN}`, `invb${RUN}@e2e.test`); save(); }
    await signInCustomer('issuer', `issuer${RUN}@e2e.test`);
    await signInCustomer('inv1', `inva${RUN}@e2e.test`);
    await signInCustomer('inv2', `invb${RUN}@e2e.test`);
    return `issuer ${state.issuer}, investors ${state.inv1}, ${state.inv2}`;
  });

  // ------------------------------------------------------------------ 3. KYC + onboarding
  await step('3 KYC 審核 → 冷錢包開戶（發行方 client＋四個錢包；投資人 client＋託管錢包）', async () => {
    const review = (id) => gql('adminA', `mutation($c:ID!){ reviewCompany(companyId:$c, action:APPROVE){ id } }`, { c: id }).catch((e) => {
      if (!/CannotReview|current state/i.test(e.message)) throw e;
    });
    await review(state.issuer);
    await gql('adminA', `mutation($c:ID!){ reviewCompanyAssetTypes(companyId:$c, approvedAssetTypes:[BOND], pendedAssetTypes:[]){ id } }`, { c: state.issuer }).catch((e) => {
      if (!/state|already/i.test(e.message)) throw e;
    });
    for (const inv of [state.inv1, state.inv2]) {
      await review(inv);
      await gql('adminA', `mutation($c:ID!){ reviewInvestorEligibility(companyId:$c, action:APPROVE, category:"institutional", validUntil:"2030-12-31"){ id } }`, { c: inv }).catch((e) => {
        if (!/state/i.test(e.message)) throw e;
      });
    }
    for (const c of [state.issuer, state.inv1, state.inv2]) await onboarded(c);
    const wallets = await sql(`SELECT c."companyId", w.purpose, w."walletId" FROM "VaultWallets" w JOIN "VaultClients" c ON c.id=w."vaultClientId" WHERE w.status='COMPLETED' ORDER BY 1,2`);
    return wallets.map((w) => `${w.companyId}:${w.purpose}`).join(' ');
  });

  // ------------------------------------------------------------------ 4. bond + review
  await step('4 發行方建立債券（上傳條款 PDF）→ 兩位 admin 核准 → 發行方確認', async () => {
    await gql('adminA', `mutation($c:ID!){ updateCompanyAssetTypeFees(companyId:$c, inputs:[{assetTypeId:BOND, fee:"100"}]){ id } }`, { c: state.issuer });
    if (!state.bond) {
      const pdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
      const termsFileId = await L.upload('issuer', 'e2e-terms.pdf', pdf);
      state.profile = PROFILE_NAME; save();
      const r = await gql('issuer', `mutation($i:CreateBondInput!){ createBondAsset(input:$i){ id } }`, {
        i: {
          tokenName: P.tokenName, tokenSymbol: P.tokenSymbol, decimals: 0,
          tokenIdentifier: P.tokenIdentifier, termsName: P.termsName, termsFileId,
          onChainInformation: P.onChainInformation, isin: isin(P.isinBody),
          issuer: P.issuerName, issueSize: { value: P.issueSize, currency: P.currency },
          issueDate: today(0), repaymentDate: today(P.tenorDays), fixedInterestRate: P.couponPercent,
          minDenomination: '1', additionalAttributes: [],
        },
      });
      state.bond = r.createBondAsset.id; save();
    }
    const id = state.bond;
    for (const who of ['adminA', 'adminB']) {
      await gql(who, `mutation($a:ID!){ reviewAsset(assetId:$a, approve:true){ id } }`, { a: id }).catch((e) => {
        if (!/already|state|status/i.test(e.message)) throw e;
      });
    }
    await gql('issuer', `mutation($a:ID!){ lockAssetDigitizationFee(assetId:$a){ id } }`, { a: id }).catch((e) => {
      if (!/already|state|status/i.test(e.message)) throw e;
    });
    await gql('issuer', `mutation($a:ID!){ confirmAsset(assetId:$a, confirm:true){ id } }`, { a: id }).catch((e) => {
      if (!/already|state|status/i.test(e.message)) throw e;
    });
    return `asset ${id}`;
  });

  // ------------------------------------------------------------------ 5. CMTAT setup
  await step('5 CMTAT 合約設定：上傳條款 → 部署 → 六個角色 → 鏈上確認 READY', async () => {
    const row = await until('CMTAT setup READY', async () => {
      const [t] = await sql(`SELECT status, "cmtatTokenId", "contractAddress", roles, "lastError" FROM "CmtatTokens" WHERE "assetId"=$1`, [state.bond]);
      if (t && /FAIL|ATTENTION/.test(t.status)) throw new Error(`${t.status} ${JSON.stringify(t.lastError)}`);
      return t?.status === 'READY' && t;
    }, 180_000);
    state.cmtatTokenId = row.cmtatTokenId; save();
    const roles = (row.roles ?? []).map((r) => `${r.role}→${r.purpose}`).join(', ');
    return `${row.cmtatTokenId} ${row.contractAddress}; ${roles}`;
  });

  const bondStatus = async () => (await sql(`SELECT "issuanceStatus" s FROM "BondAssets" WHERE "assetId"=$1`, [state.bond]))[0].s;
  const intentDone = (label, getId) => until(label, async () => {
    const id = await getId();
    if (!id) return false;
    const [i] = await sql(`SELECT status FROM "BusinessIntents" WHERE id=$1`, [id]);
    if (i && /FAIL|ATTENTION/.test(i.status)) throw new Error(`${label}: intent ${i.status}`);
    return i?.status === 'COMPLETED' && i.status;
  }, 120_000);

  // ------------------------------------------------------------------ 6. offering
  await step('6 發行方設定募集條款並排程 → 排程開放 → 兩位投資人認購 → 發行方提前截止', async () => {
    let [o] = await sql(`SELECT * FROM "Offerings" WHERE "assetId"=$1`, [state.bond]);
    if (!o) {
      const start = new Date(Date.now() + 5_000).toISOString();
      const end = new Date(Date.now() + 864e5).toISOString();
      await gql('issuer', `mutation($a:ID!,$i:OfferingTermsInputDto!){ saveBondOfferingTerms(assetId:$a, input:$i){ id } }`, {
        a: state.bond,
        i: { subscriptionStartAt: start, subscriptionEndAt: end, settlementDate: today(3), minSubscriptionUnits: P.minSubscriptionUnits,
             incrementUnits: '1', maxIssueUnits: P.issueSize, unitNominal: P.unitNominal, currency: P.currency, issuePricePercent: '100' },
      });
      await gql('issuer', `mutation($a:ID!){ scheduleBondOffering(assetId:$a){ id } }`, { a: state.bond });
      [o] = await sql(`SELECT * FROM "Offerings" WHERE "assetId"=$1`, [state.bond]);
    }
    state.offering = o.id; save();
    await until('offering OPEN', async () => (await sql(`SELECT status FROM "Offerings" WHERE id=$1`, [o.id]))[0].status !== 'SCHEDULED');
    const subs = await sql(`SELECT * FROM "Subscriptions" WHERE "offeringId"=$1 AND status<>'CANCELLED'`, [o.id]);
    if (subs.length === 0) {
      await gql('inv1', `mutation($o:ID!,$u:String!){ subscribeToBondOffering(offeringId:$o, units:$u){ id } }`, { o: o.id, u: P.subscriptions[0] });
      await gql('inv2', `mutation($o:ID!,$u:String!){ subscribeToBondOffering(offeringId:$o, units:$u){ id } }`, { o: o.id, u: P.subscriptions[1] });
    }
    if ((await sql(`SELECT status FROM "Offerings" WHERE id=$1`, [o.id]))[0].status === 'OPEN') {
      await gql('issuer', `mutation($a:ID!){ closeBondOffering(assetId:$a){ id } }`, { a: state.bond });
    }
    const [after] = await sql(`SELECT status FROM "Offerings" WHERE id=$1`, [o.id]);
    return `offering ${o.id} ${after.status}`;
  });

  // ------------------------------------------------------------------ 7. allocation + allowlist
  await step('7 發行方配售並送審 → admin 核准 → BATCH_SET_ALLOWLIST 完成', async () => {
    let [book] = await sql(`SELECT * FROM "AllocationBooks" WHERE "offeringId"=$1`, [state.offering]);
    if (!book || book.status === 'DRAFT') {
      const subs = await sql(`SELECT id, units FROM "Subscriptions" WHERE "offeringId"=$1 AND status<>'CANCELLED' ORDER BY id`, [state.offering]);
      await gql('issuer', `mutation($a:ID!,$i:AllocationDraftInputDto!){ saveAllocationDraft(assetId:$a, input:$i){ id } }`, {
        a: state.bond, i: { lines: subs.map((x) => ({ subscriptionId: String(x.id), units: String(x.units) })) },
      });
      await gql('issuer', `mutation($a:ID!){ submitAllocation(assetId:$a){ id } }`, { a: state.bond });
      [book] = await sql(`SELECT * FROM "AllocationBooks" WHERE "offeringId"=$1`, [state.offering]);
    }
    state.book = book.id; save();
    if (book.status === 'SUBMITTED') {
      await gql('adminB', `mutation($b:ID!,$v:Int!){ approveAllocation(allocationBookId:$b, version:$v){ id } }`, { b: book.id, v: book.version });
    }
    await until('allowlist COMPLETED', async () => {
      const [b] = await sql(`SELECT "allowlistStatus" s FROM "AllocationBooks" WHERE id=$1`, [book.id]);
      if (/FAIL|ATTENTION/.test(b.s)) throw new Error(b.s);
      return b.s === 'COMPLETED';
    });
    const ms = await L.mockState();
    return `book ${book.id}; mock allowlisted holders: ${JSON.stringify(allowlisted(ms, state.cmtatTokenId))}`;
  });

  // ------------------------------------------------------------------ 8. payment + mint
  await step('8 admin 確認兩筆款項 → BATCH_MINT → 債券 ISSUED', async () => {
    const allocations = await sql(`SELECT a.id, a.units, s."confirmedAt" FROM "Allocations" a LEFT JOIN "Settlements" s ON s."allocationId"=a.id WHERE a."allocationBookId"=$1 ORDER BY a.id`, [state.book]);
    for (const a of allocations) {
      if (a.confirmedAt) continue;
      await gql('adminA', `mutation($a:ID!,$i:AllocationPaymentInputDto!){ confirmAllocationPayment(allocationId:$a, input:$i){ id } }`, {
        a: String(a.id), i: { amountReceived: String(BigInt(a.units) * BigInt(P.unitNominal)), receivedOn: today(0), paymentReference: `PAY-${a.id}` },
      });
    }
    if ((await bondStatus()) !== 'ISSUED') {
      const [batch] = await sql(`SELECT id FROM "MintBatches" WHERE "allocationBookId"=$1`, [state.book]);
      if (!batch) await gql('adminA', `mutation($b:ID!){ sendSettlementMint(allocationBookId:$b){ id } }`, { b: state.book });
    }
    await intentDone('mint intent', async () => (await sql(`SELECT "intentId" FROM "MintBatches" WHERE "allocationBookId"=$1`, [state.book]))[0]?.intentId);
    await until('bond ISSUED', async () => (await bondStatus()) === 'ISSUED');
    const ms = await L.mockState();
    return `register and mock: ${await compareHoldings(ms)}`;
  });

  // ------------------------------------------------------------------ 9. transfer
  await step(`9 投資人 A 轉讓 ${P.transferUnits} 單位給投資人 B → admin 核准 → BURN_AND_MINT`, async () => {
    let [c] = await sql(`SELECT * FROM "LifecycleChanges" WHERE "assetId"=$1 AND kind='TRANSFER' ORDER BY id DESC LIMIT 1`, [state.bond]);
    if (!c) {
      await gql('inv1', `mutation($a:ID!,$to:String!,$u:String!){ requestBondTransfer(assetId:$a, toRegistrationNo:$to, units:$u, reason:"e2e transfer"){ id } }`, {
        a: state.bond, to: `INC-INVB${RUN}`, u: P.transferUnits,
      });
      [c] = await sql(`SELECT * FROM "LifecycleChanges" WHERE "assetId"=$1 AND kind='TRANSFER' ORDER BY id DESC LIMIT 1`, [state.bond]);
    }
    if (c.status === 'PENDING_APPROVAL') {
      await gql('adminA', `mutation($id:ID!){ approveLifecycleChange(id:$id, note:"ok"){ id } }`, { id: String(c.id) });
    }
    await until('transfer COMPLETED', async () => {
      const [x] = await sql(`SELECT status, failure FROM "LifecycleChanges" WHERE id=$1`, [c.id]);
      if (/FAIL/.test(x.status)) throw new Error(`${x.status} ${JSON.stringify(x.failure)}`);
      return x.status === 'COMPLETED';
    });
    const ms = await L.mockState();
    return `register and mock: ${await compareHoldings(ms)}`;
  });

  // ------------------------------------------------------------------ 10. maturity
  await step('10 到期：到期日改成今天（時間捷徑）→ listener 排程把債券轉成 MATURED', async () => {
    if ((await bondStatus()) === 'ISSUED') {
      await sql(`UPDATE "BondAssets" SET "repaymentDate"=$1 WHERE "assetId"=$2`, [today(0), state.bond]);
    }
    await until('bond MATURED', async () => ['MATURED', 'REDEEMING', 'REDEEMED'].includes(await bondStatus()), 90_000);
    return await bondStatus();
  });

  // ------------------------------------------------------------------ 11. redemption
  await step('11 admin 確認每位持有人的本金付款 → BATCH_BURN → 債券 REDEEMED', async () => {
    const holders = await sql(`SELECT "walletId", SUM(units)::text u FROM "RegisterEntries" WHERE "assetId"=$1 GROUP BY 1 HAVING SUM(units)<>0`, [state.bond]);
    const noWallet = holders.filter((h) => !h.walletId);
    if (noWallet.length) throw new Error(`register has ${noWallet.length} holding(s) without a walletId: ${noWallet.map((h) => h.u).join(', ')}`);
    for (const h of holders) {
      const [done] = await sql(`SELECT id FROM "Redemptions" WHERE "assetId"=$1 AND "walletId"=$2`, [state.bond, h.walletId]);
      if (done) continue;
      await gql('adminA', `mutation($i:RedemptionPaymentInput!){ confirmRedemptionPayment(input:$i){ id } }`, {
        i: { assetId: state.bond, walletId: h.walletId, amountPaid: String(BigInt(h.u) * BigInt(P.unitNominal)), currency: P.currency, paidOn: today(0), paymentReference: `RED-${h.walletId.slice(0, 8)}` },
      });
    }
    if ((await bondStatus()) !== 'REDEEMED') {
      const [batch] = await sql(`SELECT id FROM "BurnBatches" WHERE "assetId"=$1`, [state.bond]);
      if (!batch) await gql('adminA', `mutation($a:ID!){ sendRedemptionBurn(assetId:$a){ __typename } }`, { a: state.bond });
    }
    await intentDone('burn intent', async () => (await sql(`SELECT "intentId" FROM "BurnBatches" WHERE "assetId"=$1 ORDER BY id DESC`, [state.bond]))[0]?.intentId);
    await until('bond REDEEMED', async () => (await bondStatus()) === 'REDEEMED', 90_000);
    const ms = await L.mockState();
    return `register and mock: ${await compareHoldings(ms, true)}; mock supply 0`;
  });

  // ------------------------------------------------------------------ 12. reconciliation
  await step('12 admin 對帳：DigiQuick 名冊 vs mockserver 帳本與鏈上', async () => {
    const { reconcileBond: { id } } = await gql('adminA', `mutation($a:ID!){ reconcileBond(assetId:$a){ id } }`, { a: state.bond });
    const r = await until('reconciliation finished', async () => {
      const [x] = await sql(`SELECT * FROM "Reconciliations" WHERE id=$1`, [id]);
      return x && x.finishedAt && x;
    });
    if (r.status !== 'MATCHED' || r.mismatchCount !== 0 || r.registerTotal !== '0' || r.chainTotalSupply !== '0') {
      throw new Error(`${r.status}: register ${r.registerTotal}, chain supply ${r.chainTotalSupply}, ${r.mismatchCount} mismatches ${r.error ?? ''}`);
    }
    return `${r.status}, register ${r.registerTotal}, chain supply ${r.chainTotalSupply}, mismatches ${r.mismatchCount}`;
  });

  // ------------------------------------------------------------------ summary
  const reqs = await sql(`SELECT "cmtatAction", "operationType", status, COUNT(*)::int n FROM "VaultRequests" GROUP BY 1,2,3 ORDER BY 2,1`);
  console.log('\n送到 mockserver 的請求：');
  for (const r of reqs) console.log(`  ${r.operationType}${r.cmtatAction ? ' ' + r.cmtatAction : ''}: ${r.n} × ${r.status}`);
  const exceptions = await sql(`SELECT COUNT(*)::int n FROM "VaultRequests" WHERE "exceptionStatus"='OPEN'`);
  console.log(`  open exceptions: ${exceptions[0].n}`);
  assert.equal(exceptions[0].n, 0, 'the flow left unresolved vault exceptions');
}

main()
  .catch((e) => {
    // step() already printed its own failures; anything else (setup, summary queries) is shown here
    if (!e?.stepFailure) console.error(`\nFAIL outside the steps: ${e?.stack ?? e}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    const ok = L.results.filter((r) => r.ok).length;
    console.log(`\n${ok}/${L.results.length} steps passed`);
    await L.closeDb();
  });
