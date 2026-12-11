/**
 * Bileşen ihtiyacı = ebeveyn ihtiyacı × (bileşen miktarı / ağaç baz miktarı) × (1 + fire / 100).
 */
function bomComponentNeed({ parentQty, componentQty, baseQty, scrapPct }) {
    const base = Number(baseQty) || 1;
    const scrap = Math.max(0, Number(scrapPct) || 0);
    return (Number(componentQty) / base) * Number(parentQty || 0) * (1 + scrap / 100);
}

module.exports = { bomComponentNeed };
