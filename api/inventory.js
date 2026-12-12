import { MongoClient, ObjectId } from 'mongodb';

const uri = process.env.TAGS_MONGO;
let client;

async function getClient() {
  if (!client) {
    client = new MongoClient(uri);
    await client.connect();
  }
  return client;
}

// ── Shared helper: compute stockStatus from actual numbers ───────────────────
// Single source of truth — used everywhere in this file
function computeStockStatus(availableStock, lowStockAlert, trackInventory = true) {
  if (availableStock <= 0) return 'out_of_stock';
  if (trackInventory && availableStock <= (lowStockAlert || 5)) return 'low_stock';
  return 'in_stock';
}

// Maps a real stockStatus to what customers should see. Used by the
// auto-sync path — manual overrides never go through this mapping.
function stockStatusToFrontendStatus(stockStatus) {
  if (stockStatus === 'out_of_stock') return 'out_of_stock';
  if (stockStatus === 'low_stock') return 'low_stock';
  return 'normal';
}

// Call this after ANY stock quantity change (manual adjustment, sale,
// sale edit/delete, PO receive/edit). Only touches frontendStatus for
// products still in "Synced" mode (visibilityAutoManaged !== false) —
// products a shop owner has manually overridden are left alone.
// NOTE: the same helper is duplicated in sales.js and purchase-orders.js
// (separate serverless functions can't share a local import here) — keep
// all three in sync if this mapping logic ever changes.
async function syncFrontendStatusIfAuto(inventoryCol, productId, invDoc) {
  if (!invDoc || invDoc.visibilityAutoManaged === false) return;
  const stockStatus = computeStockStatus(invDoc.availableStock ?? 0, invDoc.lowStockAlert, invDoc.trackInventory !== false);
  const frontendStatus = stockStatusToFrontendStatus(stockStatus);
  await inventoryCol.updateOne({ productId }, { $set: { frontendStatus, updatedAt: new Date() } });
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();

  try {
    const dbClient = await getClient();
    const db = dbClient.db('tagsdb');
    const inventoryCol = db.collection('inventory');
    const productsCol = db.collection('products');

    // ── GET ───────────────────────────────────────────────────────────────────
    if (req.method === 'GET') {
      const { action } = req.query;

      // ── FULL STOCK HISTORY OF ONE ITEM ────────────────────────────────────────────────────
      // GET /api/inventory?action=stockHistory&productId=<id>
      // The item's own history (adjustmentLog) holds sales, edits and manual changes, but NOT the stock that arrived when a purchase order
      // was received: that is saved only as a stock movement. This joins the two, newest first, so purchases appear too and each purchase
      // knows which purchase order (billId) it came from.
      if (action === 'stockHistory') {
        const pid = String(req.query.productId || '');
        if (!pid) return res.status(400).json({ error: 'productId is required' });
        const inv = await db.collection('inventory').findOne({ productId: pid }, { projection: { adjustmentLog: 1 } });
        const log = (inv?.adjustmentLog || []).map((e, idx) => ({ ...e, source: 'log', logIndex: idx }));
        const moves = await db.collection('stockMovements').find({ productId: pid, reason: { $in: ['purchase_order', 'shortage_resolution'] } }).sort({ createdAt: -1 }).limit(400).toArray();
        const purchases = moves.map(m => ({
          adjustment: m.type === 'out' ? -(Number(m.quantity) || 0) : (Number(m.quantity) || 0),
          reason: m.note || (m.reason === 'shortage_resolution' ? 'Missing stock received' : 'Received from purchase order'),
          date: m.createdAt || null, stockAfter: m.balanceAfter ?? null, source: 'purchase', billKind: 'po', billId: String(m.referenceId || ''),
        }));
        const time = e => { const t = e.date ? new Date(e.date).getTime() : 0; return Number.isFinite(t) ? t : 0; };
        const entries = [...log, ...purchases].sort((a, b) => time(b) - time(a)).slice(0, 500);
        return res.status(200).json({ entries, total: log.length + purchases.length, purchases: purchases.length });
      }

      // ── BILL BEHIND A STOCK HISTORY ENTRY ─────────────────────────────────────────────────
      // GET /api/inventory?action=bill&reason=<the entry's text>
      // The stock history only stores a text like "Sale SALE-123456" or "PO Edit — PO-2026-022 (…)" — this finds the purchase order
      // or sale (including WhatsApp/online orders, whose sale record carries the order id) it names, and returns it in one simple shape.
      if (action === 'bill') {
        const text = String(req.query.reason || req.query.ref || '').slice(0, 300);
        const pick = re => (text.match(re) || [])[0] || '';
        const poRef = pick(/\bPO-\d{4}-\d{2,}\b/i).toUpperCase();
        const saleRef = pick(/\bSALE-\d{3,}\b/i).toUpperCase();
        const ordRef = pick(/\bTAGSORD-[A-Za-z0-9]+\b/i);
        const money = n => Math.round((Number(n) || 0) * 100) / 100;
        const qtyOf = i => Number(i.quantityReceived ?? i.quantity ?? i.qty) || 0;

        // 1) purchase order — by its id when the history entry carries it (purchase receipts do), otherwise by the PO number in the text
        const poId = String(req.query.kind === 'po' ? (req.query.id || '') : '');
        if (poRef || (poId && ObjectId.isValid(poId))) {
          const po = (poId && ObjectId.isValid(poId)) ? await db.collection('purchaseOrders').findOne({ _id: new ObjectId(poId) }) : await db.collection('purchaseOrders').findOne({ poNumber: poRef });
          if (!po) return res.status(200).json({ found: false, ref: poRef || poId, message: `Purchase order ${poRef || ''} was not found (it may have been deleted).` });
          const lines = (Array.isArray(po.receivedItems) && po.receivedItems.length ? po.receivedItems : (po.items || []));
          const items = lines.map(i => ({ productId: String(i.productId || ''), name: i.productName || i.name || '', sku: i.sku || '', qty: qtyOf(i), price: money(i.costPrice), total: money(qtyOf(i) * (Number(i.costPrice) || 0)) }));
          const itemsTotal = money(items.reduce((t, i) => t + i.total, 0));
          const total = money(po.totalAmount ?? itemsTotal);
          return res.status(200).json({ found: true, kind: 'purchase', number: po.poNumber, status: po.status || '', date: po.receivedDate || po.createdAt || null, orderedOn: po.createdAt || null,
            party: { role: 'Bought from (supplier)', name: po.supplier?.name || '', contact: po.supplier?.contact || po.supplier?.phone || '', email: po.supplier?.email || '', address: po.supplier?.address || '' },
            items, totals: { itemsTotal, transport: money(po.transportCost), total, paid: money(po.paidAmount), due: money(po.dueAmount ?? (total - (Number(po.paidAmount) || 0))) },
            transportPaymentMode: po.transportPaymentMode || '', notes: po.notes || '' });
        }

        // 2) sale (counter sale, WhatsApp sale or a delivered online order — the sale record uses the order id as its number)
        const saleKeys = [saleRef, ordRef].filter(Boolean);
        let sale = null;
        if (saleKeys.length) sale = await db.collection('sales').findOne({ $or: saleKeys.flatMap(k => [{ saleNumber: k }, { orderId: k }]) });
        if (!sale && !saleKeys.length) {
          // "Order delivered — <id>" style entries: try the words of the text as an order id
          const words = Array.from(new Set(text.split(/[\s()—–:,]+/).filter(w => w.length >= 6 && /[0-9]/.test(w)))).slice(0, 6);
          for (const w of words) {
            sale = await db.collection('sales').findOne({ $or: [{ saleNumber: w }, { orderId: w }] });
            if (sale) break;
          }
        }
        if (!sale && !saleKeys.length && !/\b(order|sale)\b/i.test(text)) return res.status(200).json({ found: false, message: 'This entry is not linked to a bill (for example a manual stock correction).' });
        if (!sale) return res.status(200).json({ found: false, ref: saleKeys[0] || '', message: `${saleKeys[0] ? `Bill ${saleKeys[0]}` : 'The bill for this entry'} was not found (it may have been deleted).` });
        const order = sale.orderId ? await db.collection('orders').findOne({ orderId: sale.orderId }) : null;
        const items = (sale.items || []).map(i => ({ productId: String(i.productId || ''), name: i.productName || i.name || '', sku: '', qty: qtyOf(i), price: money(i.price), total: money(i.totalPrice ?? qtyOf(i) * (Number(i.price) || 0)) }));
        return res.status(200).json({ found: true, kind: 'sale', number: sale.saleNumber || sale.orderId || '', status: sale.status || '', date: sale.date || sale.createdAt || null, orderedOn: null,
          party: { role: 'Sold to (customer)', name: sale.customerName || order?.customerName || 'Walk-in customer', contact: sale.customerPhone || order?.customerPhone || '', email: order?.customerEmail || '', address: sale.customerAddress || order?.deliveryAddress || '' },
          items, totals: { itemsTotal: money(sale.subtotal ?? items.reduce((t, i) => t + i.total, 0)), discount: money(sale.discountAmount), tax: money(sale.taxAmount), total: money(sale.totalAmount) },
          payment: { mode: sale.paymentMode || order?.paymentMode || order?.paymentMethod || '', mixedCash: money(sale.mixedCashAmount), mixedOther: money(sale.mixedOtherAmount), mixedOtherMode: sale.mixedOtherMode || '' },
          notes: sale.notes || '' });
      }

      // ── BACKFILL DELIVERED ORDERS ─────────────────────────────────────────
      if (action === 'backfillDelivered') {
        const ordersCol = db.collection('orders');
        const deliveredOrders = await ordersCol.find({ status: 'delivered' }).toArray();

        let totalDeducted = 0;
        let skipped = 0;
        const log = [];

        for (const order of deliveredOrders) {
          if (!order.items?.length) continue;
          const orderRef = order.orderId || order._id.toString();

          for (const item of order.items) {
            const pid = item.productId;
            if (!pid) continue;

            const inv = await inventoryCol.findOne({ productId: pid });
            if (!inv || inv.trackInventory === false) { skipped++; continue; }

            const alreadyDone = (inv.adjustmentLog || []).some(
              (l) => l.reason && l.reason.includes(orderRef)
            );
            if (alreadyDone) { skipped++; continue; }

            const qty = Number(item.quantity) || 1;
            const newStock = Math.max(0, (inv.currentStock || 0) - qty);
            const available = Math.max(0, newStock - (inv.reservedStock || 0));
            const stockStatus = computeStockStatus(available, inv.lowStockAlert, inv.trackInventory);

            await inventoryCol.updateOne(
              { productId: pid },
              {
                $set: { currentStock: newStock, availableStock: available, stockStatus, updatedAt: new Date() },
                $push: {
                  adjustmentLog: {
                    adjustment: -qty,
                    reason: `Backfill – Order ${orderRef} (${order.customerName})`,
                    date: order.deliveredAt || order.updatedAt || new Date(),
                    stockAfter: newStock,
                  }
                }
              }
            );
            totalDeducted++;
            log.push({ order: orderRef, product: item.productName || pid, qty: -qty, stockAfter: newStock });
          }
        }

        return res.status(200).json({
          success: true,
          message: `Backfill complete. ${totalDeducted} deduction(s) applied, ${skipped} skipped.`,
          totalDeducted, skipped, log,
        });
      }

      // ── BULK UPDATE lowStockAlert from 10 → 5 ────────────────────────────
      if (action === 'fixAlerts') {
        const result = await inventoryCol.updateMany(
          { lowStockAlert: 10 },
          { $set: { lowStockAlert: 5, updatedAt: new Date() } }
        );
        return res.status(200).json({ success: true, updated: result.modifiedCount });
      }

      // ── ENABLE ALL TRACKING ───────────────────────────────────────────────
      // Creates inventory records for any product missing one (always out_of_stock)
      if (action === 'enableAll') {
        const allProducts = await productsCol.find({}).toArray();
        let created = 0, updated = 0;

        for (const p of allProducts) {
          const pid = p._id.toString();
          const existing = await inventoryCol.findOne({ productId: pid });

          if (existing) {
            if (existing.trackInventory === false) {
              await inventoryCol.updateOne(
                { productId: pid },
                { $set: { trackInventory: true, updatedAt: new Date() } }
              );
              updated++;
            }
          } else {
            // FIX: new records always start at 0 / out_of_stock — never assume in stock
            await inventoryCol.insertOne({
              productId: pid,
              sku: '',
              currentStock: 0,
              reservedStock: 0,
              availableStock: 0,
              lowStockAlert: 5,
              costPrice: 0,
              unit: 'pcs',
              trackInventory: true,
              stockStatus: 'out_of_stock',
              frontendStatus: 'normal',
              adjustmentLog: [],
              createdAt: new Date(),
              updatedAt: new Date(),
            });
            created++;
          }
        }

        return res.status(200).json({
          success: true,
          message: `Tracking enabled. ${created} records created, ${updated} records updated.`,
          created, updated, total: allProducts.length,
        });
      }

      // ── RECALCULATE ALL STOCK from received POs ───────────────────────────
      // Recovery tool: use if POs are deleted directly from DB
      if (action === 'recalcFromPOs') {
        const purchaseOrdersCol = db.collection('purchaseOrders');
        const receivedPOs = await purchaseOrdersCol.find({ status: 'received' }).toArray();

        // Build map: productId → total received qty from all remaining received POs
        const stockFromPOs = {};
        for (const po of receivedPOs) {
          const items = po.receivedItems || po.items || [];
          for (const item of items) {
            const pid = item.productId;
            const qty = Number(item.quantityReceived ?? item.quantity) || 0;
            stockFromPOs[pid] = (stockFromPOs[pid] || 0) + qty;
          }
        }

        const allInv = await inventoryCol.find({}).toArray();
        let updated = 0;
        const log = [];

        for (const inv of allInv) {
          const pid = inv.productId;
          const correctStock = stockFromPOs[pid] || 0;
          const reservedStock = inv.reservedStock || 0;
          const available = Math.max(0, correctStock - reservedStock);
          const stockStatus = computeStockStatus(available, inv.lowStockAlert, inv.trackInventory);

          await inventoryCol.updateOne(
            { _id: inv._id },
            { $set: { currentStock: correctStock, availableStock: available, stockStatus, updatedAt: new Date() } }
          );
          updated++;
          log.push({ productId: pid, correctStock, available, stockStatus });
        }

        return res.status(200).json({
          success: true,
          message: `Recalculated stock for ${updated} products from ${receivedPOs.length} received POs.`,
          updated, log,
        });
      }

      // ── MARGIN SUMMARY (for a dashboard widget) ─────────────────────────────
      // GET /api/inventory?action=marginSummary
      // Margin % here is markup-style, matching how prices are actually set
      // elsewhere in the app: ((sellingPrice − costPrice) / costPrice) × 100.
      // Two versions of each figure are returned:
      //   - simple average  → treats every product equally, regardless of stock
      //   - stock-weighted  → weighted by availableStock, so a product with
      //     200 units in stock counts far more than one with 2 units. This is
      //     the more useful number for "anticipated profit" since it reflects
      //     what would actually be earned if current stock sold out.
      // Discounted-price figures only consider products that actually HAVE a
      // discountedPrice set (i.e. currently on sale) — products without one
      // are left out of that half of the calculation entirely, not treated as 0%.
      if (action === 'marginSummary') {
        const allProducts = await productsCol.find({}).toArray();
        const allInventory = await inventoryCol.find({}).toArray();
        const invMap = {};
        allInventory.forEach(i => { invMap[i.productId] = i; });

        let origSum = 0, origWeightedSum = 0, origStockSum = 0, origCount = 0;
        let discSum = 0, discWeightedSum = 0, discStockSum = 0, discCount = 0;
        let anticipatedProfitOriginal = 0, anticipatedProfitDiscounted = 0;
        let skippedNoCost = 0;

        for (const p of allProducts) {
          const pid = p._id.toString();
          const inv = invMap[pid];
          const costPrice = Number(inv?.costPrice) || 0;
          if (costPrice <= 0) { skippedNoCost++; continue; }

          const availableStock = Math.max(0, Number(inv?.availableStock) || 0);
          const originalPrice = Number(p.originalPrice || p.price || 0);
          const discountedPrice = Number(p.discountedPrice || 0);

          if (originalPrice > 0) {
            const marginPct = ((originalPrice - costPrice) / costPrice) * 100;
            origSum += marginPct;
            origCount++;
            origWeightedSum += marginPct * availableStock;
            origStockSum += availableStock;
            anticipatedProfitOriginal += (originalPrice - costPrice) * availableStock;
          }

          if (discountedPrice > 0) {
            const marginPct = ((discountedPrice - costPrice) / costPrice) * 100;
            discSum += marginPct;
            discCount++;
            discWeightedSum += marginPct * availableStock;
            discStockSum += availableStock;
            anticipatedProfitDiscounted += (discountedPrice - costPrice) * availableStock;
          }
        }

        return res.status(200).json({
          success: true,
          original: {
            avgMarginPercent: origCount > 0 ? origSum / origCount : null,
            stockWeightedMarginPercent: origStockSum > 0 ? origWeightedSum / origStockSum : null,
            productsConsidered: origCount,
            anticipatedProfit: anticipatedProfitOriginal,
          },
          discounted: {
            avgMarginPercent: discCount > 0 ? discSum / discCount : null,
            stockWeightedMarginPercent: discStockSum > 0 ? discWeightedSum / discStockSum : null,
            productsConsidered: discCount,
            anticipatedProfit: anticipatedProfitDiscounted,
          },
          skippedNoCostPrice: skippedNoCost,
          totalProducts: allProducts.length,
        });
      }

      // ── STOCK VISIBILITY PANEL ────────────────────────────────────────────
      if (action === 'visibilityPanel') {
        const allInventory = await inventoryCol
          .find({ trackInventory: true })
          .toArray();

        const enriched = await Promise.all(allInventory.map(async (inv) => {
          const product = await productsCol.findOne({ _id: new ObjectId(inv.productId) }).catch(() => null);

          const available = inv.availableStock || 0;
          const alert = inv.lowStockAlert || 5;
          // Always recompute — never trust the stored string
          const stockStatus = computeStockStatus(available, alert, inv.trackInventory);

          // Sync back to DB if it drifted
          if (stockStatus !== inv.stockStatus) {
            await inventoryCol.updateOne(
              { _id: inv._id },
              { $set: { stockStatus, updatedAt: new Date() } }
            );
          }

          return {
            productId: inv.productId,
            inventoryId: inv._id.toString(),
            productName: product?.name || 'Unknown',
            category: product?.category || '-',
            image: product?.imageUrls?.[0] || product?.imageUrl || product?.image || '',
            price: product?.price || 0,
            currentStock: inv.currentStock || 0,
            availableStock: available,
            lowStockAlert: alert,
            stockStatus,
            frontendStatus: inv.frontendStatus || 'normal',
            visibilityAutoManaged: inv.visibilityAutoManaged !== false,
          };
        }));

        return res.status(200).json(enriched);
      }

      // ── FULL INVENTORY LIST (default) ─────────────────────────────────────
      const allProducts = await productsCol.find({}).sort({ createdAt: -1 }).toArray();
      const allInventory = await inventoryCol.find({}).toArray();

      const inventoryMap = {};
      allInventory.forEach(item => { inventoryMap[item.productId] = item; });

      const result = allProducts.map(p => {
        const pid = p._id.toString();
        const stock = inventoryMap[pid];

        if (stock) {
          const availableStock = stock.availableStock || 0;
          const lowStockAlert = stock.lowStockAlert || 5;
          const trackInventory = stock.trackInventory !== false;
          // Always compute live — never use stored stockStatus string as source of truth
          const stockStatus = computeStockStatus(availableStock, lowStockAlert, trackInventory);
          const isInStock = availableStock > 0;
          const isLowStock = trackInventory && availableStock <= lowStockAlert && availableStock > 0;

          return {
            _id: pid,
            name: p.name,
            category: p.category,
            subCategory: p.subCategory,
            price: p.price,
            originalPrice: p.originalPrice,
            discountedPrice: p.discountedPrice,
            image: p.imageUrls?.[0] || p.imageUrl || p.image || '',
            stock: {
              inventoryId: stock._id.toString(),
              sku: stock.sku || '',
              currentStock: stock.currentStock || 0,
              reservedStock: stock.reservedStock || 0,
              availableStock,
              lowStockAlert,
              costPrice: stock.costPrice || 0,
              unit: stock.unit || 'pcs',
              trackInventory,
              isInStock,
              isLowStock,
              stockStatus,            // computed live
              frontendStatus: stock.frontendStatus || 'normal',
              adjustmentLog: stock.adjustmentLog || [],
              updatedAt: stock.updatedAt,
            }
          };
        } else {
          // FIX: No inventory record = out of stock, not in stock
          return {
            _id: pid,
            name: p.name,
            category: p.category,
            subCategory: p.subCategory,
            price: p.price,
            originalPrice: p.originalPrice,
            discountedPrice: p.discountedPrice,
            image: p.imageUrls?.[0] || p.imageUrl || p.image || '',
            stock: {
              inventoryId: null,
              sku: '',
              currentStock: 0,
              reservedStock: 0,
              availableStock: 0,
              lowStockAlert: 5,
              costPrice: 0,
              unit: 'pcs',
              trackInventory: false,
              isInStock: false,
              isLowStock: false,
              stockStatus: 'out_of_stock',
              frontendStatus: 'normal',
              adjustmentLog: [],
              updatedAt: null,
            }
          };
        }
      });

      return res.status(200).json(result);
    }

    // ── POST: create or update inventory for a product ────────────────────────
    if (req.method === 'POST') {
      const { productId, sku, currentStock, lowStockAlert, costPrice, unit, trackInventory, reservedStock } = req.body;
      if (!productId) return res.status(400).json({ error: 'productId is required' });

      const cs = Number(currentStock) || 0;
      const rs = Number(reservedStock) || 0;
      const available = Math.max(0, cs - rs);
      const alert = Number(lowStockAlert) || 5;
      const track = trackInventory !== false;
      const existing = await inventoryCol.findOne({ productId });
      const stockStatus = computeStockStatus(available, alert, track);

      const data = {
        sku: sku || '',
        currentStock: cs,
        reservedStock: rs,
        availableStock: available,
        lowStockAlert: alert,
        costPrice: Number(costPrice) || 0,
        unit: unit || 'pcs',
        trackInventory: track,
        stockStatus,
        updatedAt: new Date(),
      };

      if (existing) {
        await inventoryCol.updateOne({ productId }, { $set: data });
        return res.status(200).json({ success: true, updated: true });
      } else {
        await inventoryCol.insertOne({
          productId, ...data,
          frontendStatus: 'normal',
          adjustmentLog: [],
          createdAt: new Date(),
        });
        return res.status(201).json({ success: true, created: true });
      }
    }

    // ── PUT: quick stock adjustment (+/-) ─────────────────────────────────────
    if (req.method === 'PUT') {
      const { productId, adjustment, reason } = req.body;
      if (!productId) return res.status(400).json({ error: 'productId is required' });

      const existing = await inventoryCol.findOne({ productId });
      if (!existing) return res.status(404).json({ error: 'Inventory not found. Save inventory first.' });

      const newStock = Math.max(0, (existing.currentStock || 0) + (Number(adjustment) || 0));
      const available = Math.max(0, newStock - (existing.reservedStock || 0));
      const stockStatus = computeStockStatus(available, existing.lowStockAlert, existing.trackInventory);

      await inventoryCol.updateOne(
        { productId },
        {
          $set: { currentStock: newStock, availableStock: available, stockStatus, updatedAt: new Date() },
          $push: {
            adjustmentLog: {
              adjustment: Number(adjustment),
              reason: reason || 'Manual adjustment',
              date: new Date(),
              stockAfter: newStock,
            }
          }
        }
      );
      await syncFrontendStatusIfAuto(inventoryCol, productId, { ...existing, availableStock: available });

      return res.status(200).json({ success: true, newStock, available, stockStatus });
    }

    // ── PATCH: update frontendStatus OR delete a specific adjustmentLog entry ─
    if (req.method === 'PATCH') {
      const { productId, productIds, frontendStatus, autoManaged, action, index } = req.body;

      // ── Bulk visibility update — used by the mass-update UI ────────────────
      // A manual status push always means "I'm taking manual control" — so it
      // also switches the item out of Synced mode, or automation would just
      // overwrite this choice the next time stock changes.
      if (action === 'bulkVisibility') {
        if (!Array.isArray(productIds) || productIds.length === 0) {
          return res.status(400).json({ error: 'productIds (non-empty array) is required' });
        }
        const validStatuses = ['normal', 'low_stock', 'out_of_stock', 'hidden'];
        if (!validStatuses.includes(frontendStatus)) {
          return res.status(400).json({ error: `frontendStatus must be one of: ${validStatuses.join(', ')}` });
        }
        const result = await inventoryCol.updateMany(
          { productId: { $in: productIds } },
          { $set: { frontendStatus, visibilityAutoManaged: false, updatedAt: new Date() } }
        );
        return res.status(200).json({ success: true, matched: result.matchedCount, modified: result.modifiedCount, frontendStatus });
      }

      // ── Bulk Synced/Manual toggle ────────────────────────────────────────
      // Switching a batch back to Synced immediately recomputes each item's
      // frontendStatus from its current real stock, so it snaps into the
      // right state right away instead of waiting for the next stock change.
      if (action === 'bulkAutoManaged') {
        if (!Array.isArray(productIds) || productIds.length === 0) {
          return res.status(400).json({ error: 'productIds (non-empty array) is required' });
        }
        await inventoryCol.updateMany(
          { productId: { $in: productIds } },
          { $set: { visibilityAutoManaged: !!autoManaged, updatedAt: new Date() } }
        );
        if (autoManaged) {
          const docs = await inventoryCol.find({ productId: { $in: productIds } }).toArray();
          for (const doc of docs) {
            await syncFrontendStatusIfAuto(inventoryCol, doc.productId, doc);
          }
        }
        return res.status(200).json({ success: true, matched: productIds.length, autoManaged: !!autoManaged });
      }

      // ── One-time catch-up: recompute frontendStatus for EVERY Synced ──────
      // product from its current real stock, regardless of whether a stock
      // change has happened recently. Needed once after this feature is
      // deployed (or any time drift is suspected) — ongoing changes already
      // stay current automatically via syncFrontendStatusIfAuto on every
      // sale/PO/adjustment. Manually-overridden products are left untouched.
      if (action === 'syncAllNow') {
        const autoManagedDocs = await inventoryCol.find({ visibilityAutoManaged: { $ne: false } }).toArray();
        let updated = 0;
        for (const doc of autoManagedDocs) {
          const stockStatus = computeStockStatus(doc.availableStock ?? 0, doc.lowStockAlert, doc.trackInventory !== false);
          const newFrontendStatus = stockStatusToFrontendStatus(stockStatus);
          if (newFrontendStatus !== (doc.frontendStatus || 'normal')) {
            await inventoryCol.updateOne({ productId: doc.productId }, { $set: { frontendStatus: newFrontendStatus, updatedAt: new Date() } });
            updated++;
          }
        }
        return res.status(200).json({ success: true, checked: autoManagedDocs.length, updated });
      }

      if (!productId) return res.status(400).json({ error: 'productId is required' });

      const existing = await inventoryCol.findOne({ productId });
      if (!existing) return res.status(404).json({ error: 'Inventory record not found' });

      // ── Single-item Synced/Manual toggle ────────────────────────────────
      if (action === 'setAutoManaged') {
        await inventoryCol.updateOne({ productId }, { $set: { visibilityAutoManaged: !!autoManaged, updatedAt: new Date() } });
        if (autoManaged) await syncFrontendStatusIfAuto(inventoryCol, productId, existing);
        return res.status(200).json({ success: true, productId, autoManaged: !!autoManaged });
      }

      if (action === 'deleteAdjustment') {
        const idx = Number(index);
        if (isNaN(idx) || idx < 0) return res.status(400).json({ error: 'Valid index is required' });

        const log = existing.adjustmentLog || [];
        if (idx >= log.length) return res.status(400).json({ error: 'Index out of range' });

        log.splice(idx, 1);

        await inventoryCol.updateOne(
          { productId },
          { $set: { adjustmentLog: log, updatedAt: new Date() } }
        );
        return res.status(200).json({ success: true });
      }

      const validStatuses = ['normal', 'low_stock', 'out_of_stock', 'hidden'];
      if (!validStatuses.includes(frontendStatus)) {
        return res.status(400).json({ error: `frontendStatus must be one of: ${validStatuses.join(', ')}` });
      }

      await inventoryCol.updateOne(
        { productId },
        { $set: { frontendStatus, visibilityAutoManaged: false, updatedAt: new Date() } }
      );

      return res.status(200).json({ success: true, productId, frontendStatus, autoManaged: false });
    }

    // ── DELETE: remove inventory tracking ─────────────────────────────────────
    if (req.method === 'DELETE') {
      const { productId } = req.body;
      if (!productId) return res.status(400).json({ error: 'productId is required' });
      await inventoryCol.deleteOne({ productId });
      return res.status(200).json({ success: true });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (error) {
    console.error('Inventory error:', error);
    return res.status(500).json({ error: 'Database error', details: error.message });
  }
}
