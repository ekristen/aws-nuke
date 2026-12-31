'use strict';
// Dim sum surprise source. The only source is the public Ding-Ding-Projects/dim-sum-photos
// catalogue: its catalog/index.json names, and its catalog-v1* release assets for pictures.
// Both are cached in the app data folder. Nothing is bundled, generated or tracked here.
const fs = require('fs');
const path = require('path');
const installers = require('./installers');

const CATALOG_URL = 'https://raw.githubusercontent.com/Ding-Ding-Projects/dim-sum-photos/main/catalog/index.json';
const RELEASE_BASE = 'https://github.com/Ding-Ding-Projects/dim-sum-photos/releases/download/';
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

// Release volumes hold 995 pictures in the first part and 990 in each later part.
function releaseUrlForDish(dish) {
  const n = Number(String(dish.id || '').match(/(\d+)$/)?.[1] || 1);
  const part = n <= 995 ? 1 : Math.floor((n - 996) / 990) + 2;
  const tag = part === 1 ? 'catalog-v1' : `catalog-v1-part-${String(part).padStart(3, '0')}`;
  return `${RELEASE_BASE}${tag}/${path.basename(dish.image)}`;
}

function slim(index) {
  const dishes = Array.isArray(index && index.dishes) ? index.dishes : [];
  return dishes.filter((d) => d && d.id && d.name && d.name.en && d.image && d.image.path).map((d) => ({
    id: String(d.id), en: String(d.name.en), yue: String(d.name.zhHant || ''), jyutping: String(d.jyutping || ''),
    image: String(d.image.path), alt: String((d.image.alt && d.image.alt.en) || `Photograph of ${d.name.en}`),
  }));
}

class DimSum {
  constructor({ dataDir, download = installers.download, now = () => Date.now() }) {
    this.dir = path.join(dataDir, 'dimsum');
    this.download = download;
    this.now = now;
  }

  catalogFile() { return path.join(this.dir, 'catalog.json'); }

  readCache() {
    try {
      const c = JSON.parse(fs.readFileSync(this.catalogFile(), 'utf8'));
      if (c && c.source === CATALOG_URL && Array.isArray(c.dishes) && c.dishes.length) return c;
    } catch { /* missing or broken cache: fetch again */ }
    return null;
  }

  async catalog() {
    const cached = this.readCache();
    if (cached && this.now() - cached.fetchedAt < MAX_AGE_MS) return cached;
    fs.mkdirSync(this.dir, { recursive: true });
    const tmp = path.join(this.dir, 'index.download');
    try {
      const r = await this.download(CATALOG_URL, tmp);
      const dishes = slim(JSON.parse(fs.readFileSync(tmp, 'utf8')));
      if (!dishes.length) throw new Error('The public catalogue had no dishes.');
      const c = { source: CATALOG_URL, revision: r && r.sha256 ? `sha256:${r.sha256}` : 'unknown', fetchedAt: this.now(), dishes };
      fs.writeFileSync(this.catalogFile(), JSON.stringify(c));
      return c;
    } catch (e) {
      if (cached) return cached; // offline: an older cache still works
      throw e;
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  }

  // One random dish, with its picture as a data URL when the public picture can be reached.
  async pick(random = Math.random) {
    const c = await this.catalog();
    const dish = c.dishes[Math.floor(random() * c.dishes.length) % c.dishes.length];
    const out = { id: dish.id, en: dish.en, yue: dish.yue, jyutping: dish.jyutping, alt: dish.alt, image: null, imageMissing: false, source: c.source, revision: c.revision };
    const file = path.join(this.dir, 'images', path.basename(dish.image));
    try {
      if (!fs.existsSync(file)) {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        await this.download(releaseUrlForDish(dish), `${file}.part`);
        fs.renameSync(`${file}.part`, file);
      }
      const buf = fs.readFileSync(file);
      if (buf.length > MAX_IMAGE_BYTES || buf.slice(1, 4).toString() !== 'PNG') throw new Error('Not a PNG picture.');
      out.image = `data:image/png;base64,${buf.toString('base64')}`;
    } catch {
      fs.rmSync(`${file}.part`, { force: true });
      out.imageMissing = true;
    }
    return out;
  }
}

module.exports = { DimSum, releaseUrlForDish, slim, CATALOG_URL };
