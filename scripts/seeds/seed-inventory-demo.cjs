// Explicit, additive demo seed. Run with --owner EMAIL --business BUSINESS_ID.
// One transaction and an immutable operation marker make retries safe.
require('dotenv/config');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { neon } = require('@neondatabase/serverless');

async function main() {
  const args = process.argv.slice(2);
  const option = (name) => args[args.indexOf(name) + 1];
  assert(
    args.includes('--owner') && args.includes('--business'),
    'Supply --owner and --business',
  );
  const email = option('--owner').trim().toLowerCase();
  const businessId = option('--business');
  assert(process.env.DATABASE_URL, 'DATABASE_URL required');
  const sql = neon(process.env.DATABASE_URL, {
    fetchOptions: { signal: AbortSignal.timeout(120000) },
  });
  const owners = await sql.query(
    `SELECT b."name",u."id" AS "userId",u."name" AS "actorName",now() AS "now" FROM "BusinessMember" m JOIN "Business" b ON b."id"=m."businessId" JOIN "User" u ON u."id"=m."userId" JOIN "Role" r ON r."id"=m."roleId" WHERE b."id"=$1 AND u."email"=$2 AND m."status"='active' AND b."status"='active' AND r."type"='system' AND r."key"='owner' AND r."status"='active'`,
    [businessId, email],
  );
  assert.equal(owners.length, 1, 'An active owner must match this business');
  const owner = owners[0];
  const seedKey = 'demo-inventory-v1';
  const previous = await sql.query(
    'SELECT result FROM "InventoryOperation" WHERE "businessId"=$1 AND "key"=$2',
    [businessId, seedKey],
  );
  if (previous.length) {
    console.log(JSON.stringify({ alreadySeeded: true, ...previous[0].result }));
    return;
  }
  const id = (kind, index) =>
    `demo_${createHash('sha256').update(`${businessId}/${seedKey}/${kind}/${index}`).digest('hex').slice(0, 28)}`;
  const now = new Date(owner.now);
  const lagosDay = new Date(now.getTime() + 3600000).toISOString().slice(0, 10);
  const today = new Date(`${lagosDay}T00:00:00+01:00`).getTime();
  const start = today - 29 * 86400000;
  const catalog = [
    [
      'Groceries',
      [
        ['Premium Rice 5 kg', 8500, 11200],
        ['Vegetable Oil 1 L', 2400, 3200],
        ['Pasta 500 g', 650, 950],
        ['Tomato Paste 400 g', 1200, 1650],
        ['Granulated Sugar 1 kg', 1450, 1950],
      ],
    ],
    [
      'Beverages',
      [
        ['Bottled Water 75 cl', 180, 300],
        ['Orange Juice 1 L', 1100, 1550],
        ['Malt Drink 33 cl', 350, 550],
        ['Instant Coffee 100 g', 2800, 3900],
        ['Tea Bags 25 pack', 950, 1400],
      ],
    ],
    [
      'Personal Care',
      [
        ['Bath Soap 150 g', 400, 650],
        ['Toothpaste 100 ml', 850, 1250],
        ['Body Lotion 400 ml', 2200, 3100],
        ['Shampoo 250 ml', 1700, 2450],
        ['Hand Sanitizer 100 ml', 600, 950],
      ],
    ],
    [
      'Household',
      [
        ['Laundry Detergent 1 kg', 1500, 2150],
        ['Dishwashing Liquid 500 ml', 750, 1100],
        ['Toilet Tissue 4 pack', 1200, 1750],
        ['Kitchen Towels 2 pack', 1400, 2100],
        ['Refuse Bags 20 pack', 1000, 1500],
      ],
    ],
  ];
  const categories = catalog.map(([name], i) => ({
    id: id('category', i),
    businessId,
    name: `Demo: ${name}`,
    nameKey: `demo: ${name.toLowerCase()}`,
    description: 'Synthetic demo inventory category',
    createdAt: new Date(start - 86400000).toISOString(),
    updatedAt: now.toISOString(),
  }));
  const products = catalog.flatMap(([, items], ci) =>
    items.map(([name, cost, price], pi) => {
      const index = ci * 5 + pi;
      return {
        id: id('product', index),
        businessId,
        categoryId: categories[ci].id,
        name: `Demo: ${name}`,
        sku: `DEMO-${String(index + 1).padStart(3, '0')}`,
        barcode: `9900${createHash('sha256')
          .update(businessId)
          .digest('hex')
          .slice(0, 6)
          .split('')
          .map((c) => parseInt(c, 16) % 10)
          .join('')}${String(index + 1).padStart(3, '0')}`,
        description:
          'Synthetic demo product. Prices and transactions are for demonstration.',
        purchaseCostMinor: cost * 100,
        sellingPriceMinor: price * 100,
        lowStockThreshold: 8,
        availableQuantity: 0,
        createdAt: new Date(start - 86400000).toISOString(),
        updatedAt: now.toISOString(),
      };
    }),
  );
  const sales = [],
    lines = [],
    movements = [],
    receipts = [],
    shortages = [];
  const sold = new Map(products.map((p) => [p.id, 0]));
  for (let day = 0; day < 30; day++) {
    const count = 2 + (day % 5);
    for (let n = 0; n < count; n++) {
      const saleIndex = sales.length;
      // Today's entries are spread between midnight and the database's current time.
      const timestamp =
        day === 29
          ? today +
            Math.floor(((now.getTime() - today) * (n + 1)) / (count + 1))
          : start + day * 86400000 + (10 + n * 2) * 3600000;
      const saleId = id('sale', saleIndex);
      const saleLines = [];
      for (let j = 0; j < 3; j++) {
        const p = products[(saleIndex * 3 + j * 7) % products.length];
        const quantity = 1 + ((saleIndex + j) % 3);
        const category = categories.find((c) => c.id === p.categoryId);
        const line = {
          id: id('line', lines.length),
          businessId,
          saleId,
          productId: p.id,
          productName: p.name,
          categoryId: p.categoryId,
          categoryName: category.name,
          barcode: p.barcode,
          sku: p.sku,
          quantity,
          sellingPriceMinor: p.sellingPriceMinor,
          purchaseCostMinor: p.purchaseCostMinor,
          totalMinor: quantity * p.sellingPriceMinor,
          totalCostMinor: quantity * p.purchaseCostMinor,
        };
        lines.push(line);
        saleLines.push(line);
        sold.set(p.id, sold.get(p.id) + quantity);
      }
      const totalMinor = saleLines.reduce((a, l) => a + l.totalMinor, 0);
      const paymentMethod = ['cash', 'transfer', 'card'][saleIndex % 3];
      const tender =
        paymentMethod === 'cash'
          ? Math.ceil(totalMinor / 100000) * 100000
          : null;
      sales.push({
        id: saleId,
        businessId,
        number: `DEMO-${id('receipt', saleIndex).slice(5, 17).toUpperCase()}-${String(saleIndex + 1).padStart(3, '0')}`,
        businessName: owner.name,
        actorId: owner.userId,
        actorName: owner.actorName,
        paymentMethod,
        paymentStatus:
          paymentMethod === 'cash' ? 'cash_received' : 'manually_confirmed',
        customerName: `Demo customer ${String((saleIndex % 16) + 1).padStart(2, '0')}`,
        totalMinor,
        totalCostMinor: saleLines.reduce((a, l) => a + l.totalCostMinor, 0),
        tenderMinor: tender,
        changeMinor: tender === null ? 0 : tender - totalMinor,
        units: saleLines.reduce((a, l) => a + l.quantity, 0),
        occurredAt: new Date(timestamp).toISOString(),
      });
    }
  }
  const balances = new Map();
  const openShortages = new Map();
  function movement(p, action, delta, time, saleId = null, receiptId = null) {
    const before = balances.get(p.id) || 0,
      after = before + delta;
    assert(after >= 0, 'Demo ledger must never oversell');
    balances.set(p.id, after);
    movements.push({
      id: id('movement', movements.length),
      businessId,
      productId: p.id,
      categoryId: p.categoryId,
      actorId: owner.userId,
      actorName: owner.actorName,
      action,
      summary: `Demo ${action}: ${p.name}`,
      quantityDelta: delta,
      quantityBefore: before,
      quantityAfter: after,
      purchaseCostBeforeMinor:
        action === 'opening' ? null : p.purchaseCostMinor,
      purchaseCostAfterMinor: p.purchaseCostMinor,
      sellingPriceBeforeMinor:
        action === 'opening' ? null : p.sellingPriceMinor,
      sellingPriceAfterMinor: p.sellingPriceMinor,
      thresholdBefore: action === 'opening' ? null : p.lowStockThreshold,
      thresholdAfter: p.lowStockThreshold,
      reference: saleId || receiptId || seedKey,
      note: 'Synthetic demo data',
      saleId,
      receiptId,
      changes: { quantity: { before, after }, demo: true },
      occurredAt: time,
    });
    const classification =
      after === 0
        ? 'out_of_stock'
        : after <= p.lowStockThreshold
          ? 'low_stock'
          : null;
    const open = openShortages.get(p.id);
    if (open && open.classification !== classification) {
      open.endedAt = time;
      openShortages.delete(p.id);
    }
    if (classification) {
      const active = openShortages.get(p.id);
      if (active) active.minimumStock = Math.min(active.minimumStock, after);
      else {
        const episode = {
          id: id('shortage', shortages.length),
          businessId,
          productId: p.id,
          classification,
          threshold: p.lowStockThreshold,
          minimumStock: after,
          startedAt: time,
          endedAt: null,
        };
        shortages.push(episode);
        openShortages.set(p.id, episode);
      }
    }
  }
  products.forEach((p, i) => {
    const remaining = i < 2 ? 0 : i < 6 ? 2 + i : 35 + i * 4;
    const total = sold.get(p.id) + remaining;
    const received = i % 3 === 0 ? Math.min(20, Math.floor(total / 3)) : 0;
    movement(
      p,
      'opening',
      total - received,
      new Date(start - 86400000).toISOString(),
    );
    if (received) {
      const receipt = {
        id: id('receive', i),
        businessId,
        productId: p.id,
        quantity: received,
        purchaseCostMinor: p.purchaseCostMinor,
        supplier: 'Demo Wholesale Supplier',
        reference: `DEMO-RESTOCK-${i + 1}`,
        note: 'Synthetic demo restock',
        actorId: owner.userId,
        createdAt: new Date(start + 9 * 3600000).toISOString(),
      };
      receipts.push(receipt);
      movement(p, 'receive', received, receipt.createdAt, null, receipt.id);
    }
    p.availableQuantity = remaining;
  });
  for (const sale of sales)
    for (const line of lines.filter((l) => l.saleId === sale.id))
      movement(
        products.find((p) => p.id === line.productId),
        'sale',
        -line.quantity,
        sale.occurredAt,
        sale.id,
      );
  for (const p of products)
    assert.equal(balances.get(p.id), p.availableQuantity);
  const summary = {
    businessId,
    businessName: owner.name,
    seedKey,
    categories: categories.length,
    products: products.length,
    sales: sales.length,
    saleLines: lines.length,
    movements: movements.length,
    receipts: receipts.length,
    lowStockProducts: products.filter(
      (p) =>
        p.availableQuantity > 0 && p.availableQuantity <= p.lowStockThreshold,
    ).length,
    outOfStockProducts: products.filter((p) => p.availableQuantity === 0)
      .length,
    from: new Date(start).toISOString(),
    to: now.toISOString(),
    revenueMinor: sales.reduce((a, s) => a + s.totalMinor, 0),
    grossProfitMinor: sales.reduce(
      (a, s) => a + s.totalMinor - s.totalCostMinor,
      0,
    ),
  };
  if (args.includes('--dry-run')) {
    console.log(JSON.stringify({ dryRun: true, ...summary }, null, 2));
    return;
  }
  const insert = (table, rows) => {
    assert(rows.length);
    const columns = Object.keys(rows[0])
      .map((c) => `"${c}"`)
      .join(',');
    return sql.query(
      `INSERT INTO "${table}" (${columns}) SELECT ${columns} FROM jsonb_populate_recordset(NULL::"${table}",$1::jsonb)`,
      [JSON.stringify(rows)],
    );
  };
  // SQL identifiers above come exclusively from the fixed table/field lists here.
  await sql.transaction([
    sql.query(
      `SELECT b."id" FROM "BusinessMember" m JOIN "Business" b ON b."id"=m."businessId" JOIN "User" u ON u."id"=m."userId" JOIN "Role" r ON r."id"=m."roleId" WHERE b."id"=$1 AND u."email"=$2 FOR SHARE OF b,m,u,r`,
      [businessId, email],
    ),
    sql.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))::text', [
      `inventory:${businessId}`,
    ]),
    sql.query(`SELECT set_config('business_paddi.actor_id',$1,true)`, [
      owner.userId,
    ]),
    sql.query(
      `SELECT set_config('business_paddi.seed_business_id',$1,true),set_config('business_paddi.seed_owner_email',$2,true)`,
      [businessId, email],
    ),
    sql.query(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM "BusinessMember" m JOIN "Business" b ON b."id"=m."businessId" JOIN "User" u ON u."id"=m."userId" JOIN "Role" r ON r."id"=m."roleId" WHERE b."id"=current_setting('business_paddi.seed_business_id') AND u."email"=current_setting('business_paddi.seed_owner_email') AND b."status"='active' AND m."status"='active' AND r."key"='owner' AND r."type"='system' AND r."status"='active') THEN RAISE EXCEPTION 'Owner authorization changed'; END IF;
      IF EXISTS (SELECT 1 FROM "InventoryOperation" WHERE "businessId"=current_setting('business_paddi.seed_business_id') AND "key"='demo-inventory-v1') THEN RAISE EXCEPTION 'Demo seed already committed; rerun to read its summary'; END IF;
    END $$`),
    insert('InventoryCategory', categories),
    insert('InventoryProduct', products),
    insert('InventoryReceipt', receipts),
    insert('InventorySale', sales),
    insert('InventorySaleLine', lines),
    insert('InventoryMovement', movements),
    insert('InventoryShortage', shortages),
    sql.query(
      `INSERT INTO "InventoryOperation" ("businessId","key","userId","scope","requestHash","result") VALUES ($1,$2,$3,'demo-seed',$4,$5::jsonb)`,
      [
        businessId,
        seedKey,
        owner.userId,
        createHash('sha256').update(JSON.stringify(summary)).digest('hex'),
        JSON.stringify(summary),
      ],
    ),
  ]);
  console.log(JSON.stringify({ seeded: true, ...summary }, null, 2));
}
main().catch((error) => {
  console.error(error instanceof Error ? error.message : 'Demo seed failed');
  process.exitCode = 1;
});
