import React, { useState, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { Search, Filter, SlidersHorizontal, Image as ImageIcon, Tag, ChevronDown, X, Check, Pencil, Trash2, Plus, Upload, Eye, RotateCcw, Copy, Loader2, AlertTriangle, ImagePlus, Download, Wand2 } from 'lucide-react';
import LocalVideoInfo from '../components/LocalVideoInfo';
import type { LocalVideoRef } from '../lib/localVideoStore';

// ─── Types ───────────────────────────────────────────────────────────────────

interface Product {
  _id: string;
  name: string;
  category: string;
  subcategory?: string;
  ageGroups?: string[];
  originalPrice: number | string;
  discountedPrice?: number | string;
  description?: string;
  videoUrl?: string;
  localVideo?: LocalVideoRef;   // where the generated video is saved on the admin's PC (not on Cloudinary)
  imageUrl?: string;
  imageUrls?: string[];
  image?: string;
  stock?: any;   // stock/inventory info attached by the products API (when available)
  aiOrganizedAt?: string;                                         // when "Organise with AI" last reviewed this product
  aiOrganizedTasks?: { category?: boolean; age?: boolean; name?: boolean; keywords?: boolean };
  searchKeywords?: string[];                                       // AI search words (Hindi/Hinglish, synonyms) so customers find it from any related keyword       // what it checked (categories and/or age group)
}

interface EditState {
  name: string;
  originalPrice: string;
  discountedPrice: string;
  category: string;
  subcategory: string;
  ageGroups: string[];
  description: string;
  videoUrl: string;
}

// ─── Age groups (customers filter the shop by these) ─────────────────────────
const AGE_GROUPS = [
  { key: '0-2', label: '0–2 yrs' }, { key: '3-5', label: '3–5 yrs' }, { key: '6-8', label: '6–8 yrs' },
  { key: '9-12', label: '9–12 yrs' }, { key: '13+', label: '13+ yrs' },
];
const ageLabelOf = (keys?: string[]) => (keys || []).map(k => AGE_GROUPS.find(a => a.key === k)?.label || k).join(', ');
const sameAges = (a?: string[], b?: string[]) => [...(a || [])].sort().join(',') === [...(b || [])].sort().join(',');

function AgeChips({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {AGE_GROUPS.map(a => {
        const on = value.includes(a.key);
        return (
          <button type="button" key={a.key} onClick={() => onChange(on ? value.filter(k => k !== a.key) : [...value, a.key])}
            className={`px-2.5 py-1 rounded-full text-[11px] font-black border-2 transition ${on ? 'bg-[#FA5600] border-[#FA5600] text-white' : 'bg-white border-gray-200 text-gray-500 hover:border-[#FA5600] hover:text-[#FA5600]'}`}>
            {a.label}
          </button>
        );
      })}
    </div>
  );
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

// "Active" = live in the shop and has some stock activity: not hidden, and stock on hand / reserved, or any stock movement recorded.
// If the list carries no stock information at all, every product counts as active (see hasStockData in the picture finder).
const isActiveProduct = (p: Product): boolean => {
  const st = p.stock;
  if (!st) return false;
  if (st.frontendStatus === 'hidden') return false;
  return (Number(st.available ?? st.availableStock) || 0) > 0 || (Number(st.total ?? st.currentStock) || 0) > 0
    || (Number(st.reserved ?? st.reservedStock) || 0) > 0 || (Array.isArray(st.adjustmentLog) && st.adjustmentLog.length > 0);
};

const getImg = (p: Product): string | null =>
  p.imageUrls?.[0] || p.imageUrl || p.image || null;

// Every image a product has, de-duplicated, main image first
const getAllImages = (p: Product): string[] => {
  const list = [...(p.imageUrls || []), p.imageUrl || '', p.image || ''].filter(Boolean);
  return Array.from(new Set(list));
};

// Product name -> safe file name, e.g. "Red Kurti (L/XL)" -> "Red_Kurti_L_XL"
const safeFileName = (name: string): string =>
  (name || 'product').trim().replace(/[\\/:*?"<>|]+/g, ' ').replace(/[^\p{L}\p{N}\s_-]+/gu, '').replace(/\s+/g, '_').replace(/^_+|_+$/g, '').slice(0, 80) || 'product';

const extFromUrl = (url: string, mime = ''): string => {
  const m = (mime.split('/')[1] || '').toLowerCase().replace('jpeg', 'jpg').split('+')[0];
  if (m && /^[a-z0-9]{2,4}$/.test(m)) return m;
  const u = url.split('?')[0].match(/\.(jpe?g|png|webp|gif|avif)$/i);
  return u ? u[1].toLowerCase().replace('jpeg', 'jpg') : 'jpg';
};

// Downloads one image, named after the product. Falls back gracefully if the image host blocks fetch (CORS).
const downloadImage = async (url: string, baseName: string): Promise<void> => {
  const save = (href: string, filename: string) => {
    const a = document.createElement('a');
    a.href = href; a.download = filename; a.rel = 'noopener';
    document.body.appendChild(a); a.click(); a.remove();
  };
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error('bad response');
    const blob = await res.blob();
    const filename = `${baseName}.${extFromUrl(url, blob.type)}`;
    const obj = URL.createObjectURL(blob);
    save(obj, filename);
    setTimeout(() => URL.revokeObjectURL(obj), 2000);
  } catch {
    // Cloudinary can force a named download without CORS
    if (/res\.cloudinary\.com/.test(url) && url.includes('/upload/') && !url.includes('fl_attachment')) {
      save(url.replace('/upload/', `/upload/fl_attachment:${encodeURIComponent(baseName)}/`), `${baseName}.${extFromUrl(url)}`);
    } else {
      window.open(url, '_blank', 'noopener');
    }
  }
};

// Downloads all of a product's images as  <Product_Name>.jpg  or  <Product_Name>-1.jpg, -2.jpg ...
const downloadProductImages = async (p: Product, only?: { url: string; index: number }): Promise<void> => {
  const base = safeFileName(p.name);
  const all = getAllImages(p);
  if (only) {
    await downloadImage(only.url, all.length > 1 ? `${base}-${only.index + 1}` : base);
    return;
  }
  for (let i = 0; i < all.length; i++) {
    await downloadImage(all[i], all.length > 1 ? `${base}-${i + 1}` : base);
    if (i < all.length - 1) await new Promise(r => setTimeout(r, 350));
  }
};

const getPrice = (p: Product): number =>
  Number(p.discountedPrice || p.originalPrice) || 0;

const getOrigPrice = (p: Product): number => Number(p.originalPrice) || 0;

const hasDiscount = (p: Product): boolean =>
  !!p.discountedPrice && Number(p.discountedPrice) < Number(p.originalPrice);

const discountPct = (p: Product): number => {
  if (!hasDiscount(p)) return 0;
  return Math.round(((Number(p.originalPrice) - Number(p.discountedPrice)) / Number(p.originalPrice)) * 100);
};

// Rounds to nearest 5 (e.g. 22.8 → 25, 28 → 30, 31 → 30, 33 → 35)
const roundToNearest5 = (value: string): string => {
  const n = parseFloat(value);
  if (isNaN(n) || value === '') return value;
  return String(Math.round(n / 5) * 5);
};

// Rounds a raw price for display and formats it
const roundedPrice = (value: string | number | undefined): number => {
  const n = Number(value) || 0;
  return Math.round(n / 5) * 5;
};
const fmt = (value: string | number | undefined): string =>
  `₹${roundedPrice(value).toLocaleString('en-IN')}`;

// A video FILE (e.g. the animated .mp4 made in the Video section, hosted on Cloudinary) plays directly — it is not an embed link
const isDirectVideo = (url: string): boolean =>
  /\.(mp4|webm|mov|m4v)(\?|#|$)/i.test(url) || (/res\.cloudinary\.com/i.test(url) && /\/video\/upload\//i.test(url));

const getEmbedUrl = (url: string): string | null => {
  if (!url) return null;
  const yt = url.match(/youtube\.com\/watch\?v=([\w-]+)/) || url.match(/youtu\.be\/([\w-]+)/) || url.match(/youtube\.com\/shorts\/([\w-]+)/);
  if (yt) return `https://www.youtube.com/embed/${yt[1]}?rel=0`;
  if (url.includes('facebook.com') || url.includes('fb.watch'))
    return `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(url)}&show_text=false&autoplay=false`;
  const ig = url.match(/instagram\.com\/(reel|p)\/([\w-]+)/);
  if (ig) return `https://www.instagram.com/${ig[1]}/${ig[2]}/embed`;
  const tt = url.match(/tiktok\.com\/@[\w.]+\/video\/(\d+)/);
  if (tt) return `https://www.tiktok.com/embed/${tt[1]}`;
  return null;
};

// ─── Sub-components ───────────────────────────────────────────────────────────

function FilterPill({ label, active, onClick }: { label: string; active: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className={`px-3 py-1.5 rounded-xl text-xs font-black uppercase tracking-widest border-2 transition-all whitespace-nowrap
        ${active
          ? 'bg-[#FA5600] border-[#FA5600] text-white shadow-sm shadow-orange-200'
          : 'bg-white border-gray-200 text-gray-500 hover:border-[#FA5600] hover:text-[#FA5600]'}`}>
      {label}
    </button>
  );
}

// ─── High-resolution picture finder ──────────────────────────────────────────
interface HdCandidate { url: string; thumb?: string; width: number; height: number; title: string; source: string; page: string; aiMatch?: number; aiClean?: boolean; aiNote?: string; supplier?: string; supplierBy?: string; }

// How many picture searches are left this month (so the free allowance is never a surprise)
function SearchCredits() {
  const [info, setInfo] = useState<any>(null);
  useEffect(() => { fetch('/api/products?imageCredits=true').then(r => r.json()).then(setInfo).catch(() => {}); }, []);
  if (!info || !info.configured) return null;
  return (
    <p className="text-[11px] font-bold text-gray-500 bg-gray-50 border border-gray-200 rounded-lg px-3 py-1.5">
      Picture search: {info.provider === 'serpapi' ? 'SerpApi' : info.provider === 'serper' ? 'Serper' : info.provider}
      {info.left !== null && info.left !== undefined ? ` · ${info.left}${info.total ? ` of ${info.total}` : ''} searches left this month` : ''}
      {' '}· your supplier's photo is tried first and costs nothing; each Recheck uses one search.
    </p>
  );
}

// AI's verdict on a found picture: how sure it is that it shows THIS product, and whether it is a clean shop photo
function AiBadge({ c }: { c: HdCandidate }) {
  if (c.supplier) return <span title={c.supplierBy === 'code' ? 'Matched by item number' : 'Matched by name only — please check it is the same product'} className={`inline-block text-[9px] font-black px-1.5 py-0.5 rounded-full ${c.supplierBy === 'code' ? 'bg-green-100 text-green-700' : 'bg-amber-100 text-amber-700'}`}>Supplier photo · free{c.supplierBy === 'code' ? ' · item no. match' : ' · check it'}</span>;
  if (c.aiMatch === undefined) return null;
  const m = c.aiMatch;
  const cls = m >= 75 ? 'bg-green-100 text-green-700' : m >= 50 ? 'bg-amber-100 text-amber-700' : 'bg-red-100 text-red-600';
  return <span title={c.aiNote || ''} className={`inline-block text-[9px] font-black px-1.5 py-0.5 rounded-full ${cls}`}>AI {m}%{c.aiClean === false ? ' · text/watermark' : ''}{c.aiNote && c.aiClean !== false ? ` · ${c.aiNote}` : ''}</span>;
}

const searchHdImages = async (p: { name: string; category?: string }, query?: string, minSize = 800, opts?: { attempt?: number; exclude?: string[]; refUrl?: string; itemCode?: string; verify?: boolean }): Promise<HdCandidate[]> => {
  const res = await fetch('/api/products?imageSearch=true', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: p.name, category: p.category || '', query: query || '', minSize, attempt: opts?.attempt || 0, exclude: opts?.exclude || [], refUrl: opts?.refUrl || '', itemCode: opts?.itemCode || '', verify: opts?.verify !== false }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e: any = new Error(data.error || `Picture search failed (${res.status})`); e.code = data.code; throw e; }
  return data.results || [];
};

// Puts an already-hosted picture on the product as its main picture (the old main picture is replaced, or kept as an extra).
const savePictureOnProduct = async (p: Product, imageUrl: string, keepOld: boolean): Promise<Product> => {
  const current = p.imageUrls?.length ? p.imageUrls : p.imageUrl ? [p.imageUrl] : [];
  const rest = (keepOld ? current : current.slice(1)).filter(u => u !== imageUrl);
  const imageUrls = [imageUrl, ...rest];
  const body: any = { id: p._id, imageUrl, imageUrls };
  if (p.image) body.image = imageUrl;
  const put = await fetch('/api/products', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!put.ok) throw new Error('The picture was found but saving the product failed');
  return { ...p, imageUrl, imageUrls, ...(p.image ? { image: imageUrl } : {}) };
};

// Downloads the chosen picture (by link) on the server, stores it in high resolution, and puts it on the product.
const applyHdImage = async (p: Product, url: string, keepOld: boolean): Promise<{ product: Product; width: number; height: number }> => {
  const r = await fetch('/api/products?imageFromLink=true', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url, name: p.name, hd: true }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.imageUrl) throw new Error(d.error || 'Could not use that picture');
  return { product: await savePictureOnProduct(p, d.imageUrl, keepOld), width: d.width || 0, height: d.height || 0 };
};

// A picture pasted/copied from the computer: upload it with the normal uploader, then put it on the product.
const applyPastedFile = async (p: Product, file: File, keepOld: boolean): Promise<Product> => {
  const res = await fetch('/api/upload', { method: 'POST', body: file, headers: { 'Content-Type': file.type || 'image/jpeg' } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.url) throw new Error(data.error || 'Upload failed');
  return savePictureOnProduct(p, data.url, keepOld);
};

// ── Picture-size memory ─────────────────────────────────────────────────────
// Every picture's real pixel size is remembered (also between visits), so quality can be shown instantly
// and the HD finder never has to re-check a picture it already knows.
const SIZE_KEY = 'pm_img_sizes_v1';
let sizeCache: Record<string, [number, number]> = {};
try { if (typeof window !== 'undefined') sizeCache = JSON.parse(window.localStorage.getItem(SIZE_KEY) || '{}'); } catch { sizeCache = {}; }
const sizeListeners = new Set<() => void>();
let sizeSaveTimer: any = null;
const rememberSize = (url: string | null | undefined, w: number, h: number) => {
  if (!url || !w || !h) return;
  const old = sizeCache[url];
  if (old && old[0] === w && old[1] === h) return;
  sizeCache[url] = [w, h];
  sizeListeners.forEach(f => f());
  clearTimeout(sizeSaveTimer);
  sizeSaveTimer = setTimeout(() => {
    try {
      const keys = Object.keys(sizeCache);
      if (keys.length > 4000) keys.slice(0, keys.length - 4000).forEach(k => delete sizeCache[k]);
      window.localStorage.setItem(SIZE_KEY, JSON.stringify(sizeCache));
    } catch { /* storage full or blocked — fine, it just won't be remembered next visit */ }
  }, 800);
};
const getKnownSize = (url?: string | null): { w: number; h: number } | null =>
  url && sizeCache[url] ? { w: sizeCache[url][0], h: sizeCache[url][1] } : null;
const useSizeVersion = () => {
  const [v, setV] = useState(0);
  useEffect(() => { const f = () => setV(n => n + 1); sizeListeners.add(f); return () => { sizeListeners.delete(f); }; }, []);
  return v;
};

// Quality bands (shorter side of the picture, in pixels). 800+ matches the HD finder's "already good" cut-off.
const QUALITY_LOW = 600;
const QUALITY_GOOD = 800;
type Quality = 'low' | 'fair' | 'good';
const qualityOf = (sz: { w: number; h: number } | null): Quality | null => {
  if (!sz) return null;
  const side = Math.min(sz.w, sz.h);
  return side < QUALITY_LOW ? 'low' : side < QUALITY_GOOD ? 'fair' : 'good';
};

// Small coloured label: "Good · 1000×1000". Fills in by itself as pictures load.
function QualityBadge({ url, className = '' }: { url: string | null; className?: string }) {
  useSizeVersion();
  const sz = getKnownSize(url);
  const q = qualityOf(sz);
  if (!url || !sz || !q) return null;
  const word = q === 'good' ? 'Good' : q === 'fair' ? 'Fair' : 'Low';
  const tone = q === 'good' ? 'bg-green-600/90' : q === 'fair' ? 'bg-amber-500/95' : 'bg-red-600/90';
  return (
    <span title={`${sz.w}×${sz.h} px — ${word} quality${q === 'good' ? '' : ' (a sharper picture would help)'}`}
      className={`${className} ${tone} text-white text-[9px] font-black px-1.5 py-0.5 rounded-full tracking-wide whitespace-nowrap`}>
      {word} · {sz.w}×{sz.h}
    </span>
  );
}

// Loads a picture in the browser to read its real pixel size (instant if already known)
const measureImage = (url: string): Promise<{ w: number; h: number } | null> =>
  new Promise(resolve => {
    const known = getKnownSize(url);
    if (known) { resolve(known); return; }
    const im = new Image();
    const t = setTimeout(() => resolve(null), 8000);
    im.onload = () => { clearTimeout(t); rememberSize(url, im.naturalWidth, im.naturalHeight); resolve({ w: im.naturalWidth, h: im.naturalHeight }); };
    im.onerror = () => { clearTimeout(t); resolve(null); };
    im.src = url;
  });

const sizeLabel = (w: number, h: number) => (w && h ? `${w}×${h}` : 'size unknown');

// FREE mode — no search service needed. Opens Google/Bing Images (large pictures only); you copy the picture you
// like and paste it here (Ctrl+V), then one click puts it on the product in high quality.
// Shrinks a pasted picture to a small JPEG (base64) so the AI can look at it before it is saved
const fileToSmallJpegBase64 = (file: File, max = 1024): Promise<string> => new Promise((resolve, reject) => {
  const url = URL.createObjectURL(file); const img = new Image();
  img.onload = () => {
    const sc = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement('canvas'); c.width = Math.round(img.width * sc); c.height = Math.round(img.height * sc);
    const ctx = c.getContext('2d')!; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(img, 0, 0, c.width, c.height);
    URL.revokeObjectURL(url); resolve(c.toDataURL('image/jpeg', 0.85).split(',')[1]);
  };
  img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not read that picture')); };
  img.src = url;
});

function FreePicturePanel({ product, onApplied, onTextSaved }: { product: Product; onApplied: (p: Product, w: number, h: number) => void; onTextSaved?: (p: Product) => void }) {
  const [query, setQuery] = useState(product.name);
  const [name, setName] = useState(product.name);
  const [desc, setDesc] = useState(product.description || '');
  const [aiBusy, setAiBusy] = useState(false);
  const [textMsg, setTextMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [savedText, setSavedText] = useState({ name: product.name, desc: product.description || '' });
  const [link, setLink] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState('');
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [keepOld, setKeepOld] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [ok, setOk] = useState('');
  const zoneRef = useRef<HTMLDivElement>(null);

  useEffect(() => { zoneRef.current?.focus(); }, []);
  useEffect(() => () => { if (preview.startsWith('blob:')) URL.revokeObjectURL(preview); }, [preview]);

  const setPicture = async (nextFile: File | null, nextLink: string) => {
    setError(''); setOk(''); setFile(nextFile); setLink(nextLink); setSize(null);
    const src = nextFile ? URL.createObjectURL(nextFile) : nextLink;
    setPreview(src);
    if (src) setSize(await measureImage(src));
  };
  const onPaste = (e: React.ClipboardEvent) => {
    const f = Array.from(e.clipboardData?.items || []).find(i => i.kind === 'file' && i.type.startsWith('image/'))?.getAsFile();
    if (f) { e.preventDefault(); setPicture(f, ''); return; }
    const text = (e.clipboardData?.getData('text') || '').trim();
    if (/^https?:\/\//i.test(text)) { e.preventDefault(); setPicture(null, text); }
    else if (text) setError('That is not a picture or a link. Right-click the big picture and choose "Copy image" or "Copy image address".');
  };

  const textDirty = name.trim() !== savedText.name || desc.trim() !== savedText.desc;

  // Saves the new name and/or description (only what changed). A new name also updates the product's old purchase orders (server does that).
  const saveTextRaw = async (): Promise<Product> => {
    const body: any = { id: product._id };
    if (name.trim() !== savedText.name) { if (!name.trim()) throw new Error('The name cannot be empty'); body.name = name.trim(); }
    if (desc.trim() !== savedText.desc) body.description = desc.trim();
    const res = await fetch('/api/products', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!res.ok) { const d = await res.json().catch(() => ({})); throw new Error(d.error || `Could not save the name/description (${res.status})`); }
    setSavedText({ name: name.trim(), desc: desc.trim() });
    return { ...product, name: name.trim(), description: desc.trim() };
  };
  const saveTextOnly = async () => {
    setBusy(true); setTextMsg(null);
    try { const p = await saveTextRaw(); onTextSaved?.(p); setTextMsg({ ok: true, text: 'Name and description saved.' }); }
    catch (e: any) { setTextMsg({ ok: false, text: e.message || 'Could not save' }); }
    finally { setBusy(false); }
  };

  // AI writes the description from the NEW name and the picture: the one you just pasted, otherwise the product's current picture
  const writeDescription = async () => {
    if (!name.trim()) return;
    setAiBusy(true); setTextMsg(null);
    try {
      const body: any = { name: name.trim() };
      if (file) body.imageData = await fileToSmallJpegBase64(file);
      else if (/^https?:\/\//i.test(link.trim())) { if (/cloudinary\.com/i.test(link)) body.imageUrl = link.trim(); else body.imageLink = link.trim(); }
      else if (getImg(product)) body.imageUrl = getImg(product);
      const res = await fetch('/api/products?invoiceDescription=true', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.description) throw new Error(d.error || 'The AI could not write a description');
      setDesc(d.description);
      setTextMsg({ ok: true, text: d.usedPicture ? 'Written from the new name and the picture. Edit it if you like, then save.' : `Written from the name only${d.pictureNote ? ` (${d.pictureNote})` : body.imageData || body.imageLink || body.imageUrl ? '' : ' — there is no picture yet; paste one first for a better description'}.` });
    } catch (e: any) { setTextMsg({ ok: false, text: e.message || 'The AI could not write a description' }); }
    finally { setAiBusy(false); }
  };

  const use = async () => {
    if (!file && !link) return;
    setBusy(true); setError('');
    try {
      let base = product;
      if (textDirty) base = await saveTextRaw();          // name/description first, so the picture is saved under the new name
      let updated: Product, w = size?.w || 0, h = size?.h || 0;
      if (file) updated = await applyPastedFile(base, file, keepOld);
      else { const out = await applyHdImage(base, link.trim(), keepOld); updated = out.product; w = out.width || w; h = out.height || h; }
      setOk(`Picture replaced${w ? ` — ${sizeLabel(w, h)}` : ''}`);
      onApplied(updated, w, h);
    } catch (e: any) { setError(e.message || 'Could not use that picture'); }
    finally { setBusy(false); }
  };

  const q = encodeURIComponent(query.trim() || product.name);
  const small = !!size && Math.min(size.w, size.h) < 800;

  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search words"
          className="flex-1 border-2 border-gray-200 rounded-xl px-3 py-2 text-sm font-bold focus:border-[#FA5600] outline-none" />
        <a href={`https://www.google.com/search?tbm=isch&tbs=isz:l&q=${q}`} target="_blank" rel="noopener noreferrer"
          className="px-3 py-2 bg-[#FA5600] text-white rounded-xl text-xs font-black uppercase tracking-widest flex items-center whitespace-nowrap">Google Images</a>
        <a href={`https://www.bing.com/images/search?q=${q}&qft=+filterui:imagesize-large`} target="_blank" rel="noopener noreferrer"
          className="px-3 py-2 border-2 border-gray-200 text-gray-600 rounded-xl text-xs font-black uppercase tracking-widest flex items-center whitespace-nowrap">Bing</a>
      </div>
      <ol className="text-[11px] text-gray-500 list-decimal ml-4 space-y-0.5">
        <li>Open Google Images above (it only shows large pictures) and click the picture you like.</li>
        <li>Right-click the big picture → <b>Copy image</b> (or <b>Copy image address</b>).</li>
        <li>Come back here, click the box below and press <b>Ctrl+V</b>. Then press <b>Use this picture</b>.</li>
      </ol>

      <div ref={zoneRef} tabIndex={0} onPaste={onPaste}
        className="border-2 border-dashed border-gray-300 focus:border-[#FA5600] rounded-xl p-4 text-center outline-none bg-gray-50 cursor-text">
        {preview ? (
          <div className="flex items-center gap-3 text-left">
            <img src={preview} alt="" className="w-24 h-24 object-cover rounded-lg border border-gray-200" />
            <div className="text-xs">
              <p className="font-black text-gray-800">{size ? sizeLabel(size.w, size.h) : 'Checking size…'}</p>
              {small && <p className="text-amber-600 font-bold mt-0.5">Fairly small — a larger picture will look sharper.</p>}
              <p className="text-gray-400 mt-0.5">Paste again to choose a different one.</p>
            </div>
          </div>
        ) : <p className="text-xs font-black text-gray-400 uppercase tracking-widest">Click here, then press Ctrl+V to paste the picture</p>}
      </div>

      <input value={link} onChange={e => { setFile(null); setLink(e.target.value); setPreview(e.target.value); setOk(''); setError(''); }}
        onBlur={() => { if (link && !file) measureImage(link).then(setSize); }}
        placeholder="…or paste a picture link here" className="w-full border-2 border-gray-200 rounded-xl px-3 py-2 text-xs focus:border-[#FA5600] outline-none" />

      <div className="border-2 border-gray-100 rounded-xl p-3 space-y-2 bg-white">
        <p className="text-[10px] font-black uppercase tracking-widest text-gray-500">Name &amp; description <span className="normal-case font-bold text-gray-400">(optional — saved together with the picture)</span></p>
        <input value={name} onChange={e => { setName(e.target.value); setTextMsg(null); }} placeholder="Product name"
          className="w-full border-2 border-gray-200 rounded-xl px-3 py-2 text-sm font-bold focus:border-[#FA5600] outline-none" />
        <textarea value={desc} onChange={e => { setDesc(e.target.value); setTextMsg(null); }} rows={4} placeholder="Description (the AI can write it from the name and the picture)"
          className="w-full border-2 border-gray-200 rounded-xl px-3 py-2 text-xs focus:border-[#FA5600] outline-none resize-y" />
        <div className="flex gap-2 flex-wrap">
          <button type="button" onClick={writeDescription} disabled={aiBusy || busy || !name.trim()}
            className="px-3 py-2 bg-gray-900 text-white text-[11px] font-black uppercase tracking-widest rounded-lg hover:bg-gray-700 disabled:opacity-50 flex items-center gap-1.5">
            {aiBusy ? <><Loader2 className="w-3.5 h-3.5 animate-spin" /> Writing…</> : <><Wand2 className="w-3.5 h-3.5" /> Write description with AI</>}
          </button>
          <button type="button" onClick={saveTextOnly} disabled={busy || aiBusy || !textDirty}
            className="px-3 py-2 border-2 border-gray-200 text-gray-600 text-[11px] font-black uppercase tracking-widest rounded-lg hover:border-[#FA5600] hover:text-[#FA5600] disabled:opacity-40">
            Save name &amp; description only
          </button>
        </div>
        {textMsg && <p className={`text-[11px] font-bold ${textMsg.ok ? 'text-green-700' : 'text-red-600'}`}>{textMsg.text}</p>}
        {file && <p className="text-[10px] text-gray-400">The AI will look at the picture you pasted above.</p>}
      </div>

      <label className="flex items-center gap-2 text-[11px] text-gray-500 cursor-pointer">
        <input type="checkbox" checked={keepOld} onChange={e => setKeepOld(e.target.checked)} className="accent-[#FA5600]" />
        Keep the old picture as an extra image
      </label>

      {error && <div className="bg-red-50 border border-red-200 text-red-600 rounded-xl p-2.5 text-xs">{error}</div>}
      {ok && <div className="bg-green-50 border border-green-200 text-green-700 rounded-xl p-2.5 text-xs font-black">✓ {ok}</div>}
      <button onClick={use} disabled={busy || !!ok || (!file && !link.trim())}
        className="w-full py-2.5 bg-[#FA5600] text-white font-black uppercase tracking-widest text-xs rounded-xl hover:bg-[#E04A00] disabled:opacity-50 flex items-center justify-center gap-2">
        {busy ? <><Loader2 className="w-4 h-4 animate-spin" /> Saving…</> : textDirty ? 'Use this picture + save name & description' : 'Use this picture'}
      </button>
      <p className="text-[10px] text-gray-400">Most pictures on the web belong to someone else — check you may use a picture before publishing it.</p>
    </div>
  );
}

// One product, one click: shows the best high-resolution matches; clicking one puts it straight on the product.
function HdImageModal({ product, onClose, onApplied }: { product: Product; onClose: () => void; onApplied: (p: Product) => void }) {
  const [query, setQuery] = useState(product.name);
  const [results, setResults] = useState<HdCandidate[]>([]);
  const [loading, setLoading] = useState(false);
  const [tab, setTab] = useState<'free' | 'auto'>('free');
  const [searched, setSearched] = useState(false);
  const [error, setError] = useState('');
  const [errorCode, setErrorCode] = useState('');
  const [applying, setApplying] = useState('');
  const [keepOld, setKeepOld] = useState(false);
  const [done, setDone] = useState<{ w: number; h: number } | null>(null);
  const [cur, setCur] = useState<{ w: number; h: number } | null>(null);
  const img = getImg(product);

  // Round 0 = first search. "Recheck" runs another round: different wording / result page, never showing a picture again that was already shown.
  const [round, setRound] = useState(0);
  const shownRef = useRef<string[]>([]);
  const runSearch = async (q: string, nextRound: number) => {
    setLoading(true); setError(''); setErrorCode(''); setResults([]);
    try {
      if (nextRound === 0) shownRef.current = [];
      const found = await searchHdImages(product, q === product.name ? '' : q, 800, { attempt: nextRound, exclude: shownRef.current, refUrl: img || '', itemCode: (product as any).sku || '', verify: true });
      shownRef.current = [...shownRef.current, ...found.map(x => x.url)];
      setRound(nextRound); setResults(found);
      if (nextRound > 0 && found.length === 0) setError('No more different pictures found. Try other search words above.');
    } catch (e: any) { setError(e.message || 'Picture search failed'); setErrorCode(e.code || ''); }
    finally { setLoading(false); }
  };
  const search = (q: string) => runSearch(q, 0);
  const recheck = () => runSearch(query, round + 1);
  useEffect(() => { if (img) measureImage(img).then(setCur); }, []);
  // The automatic search only runs when you open its tab, so no search credit is used unless you choose it
  useEffect(() => { if (tab === 'auto' && !searched) { setSearched(true); search(product.name); } }, [tab]);

  const use = async (c: HdCandidate) => {
    setApplying(c.url); setError('');
    try {
      const out = await applyHdImage(product, c.url, keepOld);
      setDone({ w: out.width, h: out.height });
      onApplied(out.product);
      setTimeout(onClose, 1200);
    } catch (e: any) { setError(e.message || 'Could not use that picture'); setApplying(''); }
  };

  return createPortal(
    <div className="fixed inset-0 z-[110] bg-black/60 flex items-center justify-center p-4" onClick={() => !applying && onClose()}>
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-3xl max-h-[92vh] flex flex-col" onClick={e => e.stopPropagation()}>
        <div className="p-4 border-b border-gray-100 flex items-start gap-3">
          {img ? <img src={img} alt="" className="w-14 h-14 rounded-xl object-cover border border-gray-200 shrink-0" /> : <div className="w-14 h-14 rounded-xl bg-gray-100 shrink-0" />}
          <div className="flex-1 min-w-0">
            <p className="text-xs font-black uppercase tracking-widest text-[#FA5600] flex items-center gap-1.5"><ImagePlus className="w-3.5 h-3.5" /> Find high-resolution picture</p>
            <p className="text-sm font-black text-gray-900 truncate">{product.name}</p>
            <p className="text-[10px] text-gray-400 font-bold">Current picture: {img ? (cur ? sizeLabel(cur.w, cur.h) : 'checking…') : 'none'}</p>
          </div>
          <button onClick={onClose} disabled={!!applying} className="text-gray-400 hover:text-gray-700 text-lg leading-none disabled:opacity-40">✕</button>
        </div>

        <div className="px-4 pt-3 flex gap-2 border-b border-gray-100">
          {([['free', 'Free — pick it yourself'], ['auto', 'Automatic search (needs a search key)']] as const).map(([id, label]) => (
            <button key={id} onClick={() => setTab(id)}
              className={`px-3 py-2 text-[11px] font-black uppercase tracking-widest rounded-t-lg border-b-2 -mb-px ${tab === id ? 'border-[#FA5600] text-[#FA5600]' : 'border-transparent text-gray-400 hover:text-gray-600'}`}>{label}</button>
          ))}
        </div>

        {tab === 'free' ? (
          <div className="p-4 overflow-y-auto flex-1">
            <FreePicturePanel product={product} onApplied={(p, w, h) => { setDone({ w, h }); onApplied(p); setTimeout(onClose, 1400); }} onTextSaved={onApplied} />
          </div>
        ) : (<>
        <div className="p-4 border-b border-gray-100 space-y-2">
          <SearchCredits />
          <div className="flex gap-2">
            <input value={query} onChange={e => setQuery(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') search(query); }}
              placeholder="Search words (e.g. brand + model)" className="flex-1 border-2 border-gray-200 rounded-xl px-3 py-2 text-sm font-bold focus:border-[#FA5600] outline-none" />
            <button onClick={() => search(query)} disabled={loading || !!applying} className="px-4 bg-[#FA5600] text-white rounded-xl text-xs font-black uppercase tracking-widest disabled:opacity-50">Search</button>
          </div>
          <label className="flex items-center gap-2 text-[11px] text-gray-500 cursor-pointer">
            <input type="checkbox" checked={keepOld} onChange={e => setKeepOld(e.target.checked)} className="accent-[#FA5600]" />
            Keep the old picture as an extra image (otherwise it is replaced)
          </label>
        </div>

        <div className="p-4 overflow-y-auto flex-1">
          {done && <div className="mb-3 bg-green-50 border border-green-200 text-green-700 rounded-xl p-3 text-xs font-black">✓ Picture replaced{done.w ? ` — saved at ${sizeLabel(done.w, done.h)}` : ''}</div>}
          {error && (
            <div className={`mb-3 rounded-xl p-3 text-xs border ${errorCode === 'NOT_CONFIGURED' ? 'bg-amber-50 border-amber-200 text-amber-800' : 'bg-red-50 border-red-200 text-red-600'}`}>
              {error}
              {errorCode === 'NOT_CONFIGURED' && <p className="mt-1 text-[11px]">One-time setup: create an account with a picture-search provider (serper.dev or serpapi.com), then add its key to your server settings as <b>SERPER_API_KEY</b> (or <b>SERPAPI_API_KEY</b>) and redeploy.</p>}
            </div>
          )}
          {loading && <div className="py-12 text-center"><Loader2 className="w-7 h-7 text-[#FA5600] mx-auto animate-spin" /><p className="text-xs font-black text-gray-500 mt-2">Searching for high-resolution pictures…</p></div>}
          {!loading && !error && results.length === 0 && <p className="text-xs text-gray-400 text-center py-10">No high-resolution pictures found. Try different search words above.</p>}
          {searched && !loading && (
            <div className="flex items-center justify-between gap-2 mb-3">
              <p className="text-[11px] text-gray-500 font-bold">{results.length > 0 ? `Round ${round + 1} · the AI checked each picture against “${product.name}”${img ? ' and your current photo' : ''}.` : ''}</p>
              <button onClick={recheck} disabled={!!applying || !!done}
                className="shrink-0 px-3 py-2 bg-gray-900 text-white text-[11px] font-black uppercase tracking-widest rounded-lg hover:bg-gray-700 disabled:opacity-50">↻ Not right? Show different pictures</button>
            </div>
          )}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {results.map((c, i) => (
              <button key={c.url} onClick={() => use(c)} disabled={!!applying || !!done}
                className="group text-left border-2 border-gray-200 hover:border-[#FA5600] rounded-xl overflow-hidden transition disabled:opacity-60 relative">
                <div className="aspect-square bg-gray-50"><img src={c.thumb || c.url} alt={c.title} className="w-full h-full object-cover" onError={e => { const t = e.currentTarget; if (t.src !== c.url) t.src = c.url; }} /></div>
                {i === 0 && (c.aiMatch === undefined || c.aiMatch >= 75) && <span className="absolute top-1.5 left-1.5 bg-[#FA5600] text-white text-[8px] font-black uppercase px-1.5 py-0.5 rounded-full">Best match</span>}
                {applying === c.url && <div className="absolute inset-0 bg-white/70 flex items-center justify-center"><Loader2 className="w-6 h-6 text-[#FA5600] animate-spin" /></div>}
                <div className="p-2">
                  <p className="text-[11px] font-black text-gray-800">{sizeLabel(c.width, c.height)}</p>
                  <AiBadge c={c} />
                  <p className="text-[9px] text-gray-400 truncate">{(c.source || '').replace(/^https?:\/\//, '')}</p>
                </div>
              </button>
            ))}
          </div>
          <p className="text-[10px] text-gray-400 mt-4">Click a picture to use it straight away. Check you have the right to use a picture before publishing it — most pictures on the web belong to someone else.</p>
        </div>
        </>)}
      </div>
    </div>, document.body);
}

// Many products at once: finds a better picture for each, you review, then apply the ones you tick.
type HdRow = { product: Product; cur: { w: number; h: number } | null; options: HdCandidate[]; chosen: number; picked: boolean; note?: string; attempt: number; shown: string[]; busy?: boolean };

function BulkHdImageModal({ products, onClose, onApplied }: { products: Product[]; onClose: () => void; onApplied: (updated: Product[]) => void }) {
  const [phase, setPhase] = useState<'setup' | 'working' | 'review' | 'saving' | 'queue' | 'done'>('setup');
  const [mode, setMode] = useState<'free' | 'auto'>('free');   // free = you pick each picture; auto = uses a search key
  const [queue, setQueue] = useState<Product[]>([]);
  const [qIdx, setQIdx] = useState(0);
  const [tab, setTab] = useState<'all' | 'noimg'>('all');   // all products  |  only products with NO picture that are active
  const [onlyActive, setOnlyActive] = useState(true);
  const [skipAbove, setSkipAbove] = useState(800);   // skip products whose picture is already at least this many pixels (0 = replace all)
  const [maxCount, setMaxCount] = useState(50);
  const [keepOld, setKeepOld] = useState(false);
  const [rows, setRows] = useState<HdRow[]>([]);
  const [progress, setProgress] = useState({ done: 0, total: 0, label: '' });
  const [error, setError] = useState('');
  const [errorCode, setErrorCode] = useState('');
  const [saveInfo, setSaveInfo] = useState({ ok: 0, failed: 0 });
  const stopRef = useRef(false);

  const hasStockData = products.some(p => !!p.stock);
  const activeOk = (p: Product) => !onlyActive || !hasStockData || isActiveProduct(p);
  const noImgList = products.filter(p => p.name?.trim() && !getImg(p) && activeOk(p));
  const allList = products.filter(p => p.name?.trim());
  const shownCount = tab === 'noimg' ? noImgList.length : allList.length;

  const run = async () => {
    stopRef.current = false; setError(''); setErrorCode(''); setPhase('working');
    // 1. which products actually need a better picture?
    const pool = tab === 'noimg' ? noImgList : allList;
    const sizes = new Map<string, { w: number; h: number } | null>();
    setProgress({ done: 0, total: pool.length, label: 'Checking current picture sizes…' });
    let idx = 0, doneCount = 0;
    const worker = async () => {
      while (idx < pool.length && !stopRef.current) {
        const p = pool[idx++]; const u = getImg(p);
        sizes.set(p._id, u ? await measureImage(u) : null);
        setProgress({ done: ++doneCount, total: pool.length, label: 'Checking current picture sizes…' });
      }
    };
    if (tab !== 'noimg') await Promise.all(Array.from({ length: 6 }, worker));   // the no-picture tab has nothing to measure
    const targets = (tab === 'noimg' ? pool : pool).filter(p => {
      if (tab === 'noimg') return true;                     // every product here has no picture
      const sz = sizes.get(p._id);
      if (!getImg(p) || !sz) return true;                  // no picture (or unreadable) → needs one
      return skipAbove === 0 || Math.min(sz.w, sz.h) < skipAbove;
    }).slice(0, maxCount);

    // FREE mode: no searching — walk through the list one product at a time
    if (mode === 'free') {
      if (stopRef.current || targets.length === 0) { setRows([]); setPhase(targets.length === 0 ? 'review' : 'done'); return; }
      setQueue(targets); setQIdx(0); setSaveInfo({ ok: 0, failed: 0 }); setPhase('queue'); return;
    }

    // 2. search for each one (one search each, gently paced)
    const out: HdRow[] = [];
    for (let i = 0; i < targets.length; i++) {
      if (stopRef.current) break;
      const p = targets[i];
      setProgress({ done: i, total: targets.length, label: `Searching: ${p.name}` });
      try {
        const options = (await searchHdImages(p, '', 800, { refUrl: getImg(p) || '', itemCode: (p as any).sku || '', verify: true })).slice(0, 5);
        const cur = sizes.get(p._id) || null;
        const best = options[0];
        const better = !!best && (!cur || Math.min(best.width || 0, best.height || 0) > Math.min(cur.w, cur.h) * 1.2 || !best.width);
        // ticked automatically only when the AI is fairly sure it is the right product; otherwise you decide
        out.push({ product: p, cur, options, chosen: 0, picked: better && (best.supplier ? best.supplierBy === 'code' : (best.aiMatch === undefined || best.aiMatch >= 60)), attempt: 0, shown: options.map(o => o.url), note: options.length === 0 ? 'No high-resolution picture found' : undefined });
      } catch (e: any) {
        setError(e.message || 'Picture search failed'); setErrorCode(e.code || '');
        if (['QUOTA', 'NOT_CONFIGURED', 'BAD_KEY'].includes(e.code)) break;   // pointless to keep going
        out.push({ product: p, cur: sizes.get(p._id) || null, options: [], chosen: 0, picked: false, attempt: 0, shown: [], note: e.message || 'Search failed' });
      }
      await new Promise(r => setTimeout(r, 600));
    }
    setRows(out);
    setPhase('review');
  };

  // "Not right?": another round for ONE product — different wording / result page, excluding everything already shown for it
  const recheckRow = async (i: number, q?: string) => {
    const r = rows[i]; if (!r || r.busy) return;
    setRow(i, { busy: true, note: undefined });
    try {
      const found = (await searchHdImages(r.product, q || '', 800, { attempt: r.attempt + 1, exclude: r.shown, refUrl: getImg(r.product) || '', itemCode: (r.product as any).sku || '', verify: true })).slice(0, 5);
      setRows(rs => rs.map((x, k) => k === i ? { ...x, options: found, chosen: 0, picked: false, busy: false, attempt: x.attempt + 1, shown: [...x.shown, ...found.map(o => o.url)], note: found.length === 0 ? 'No more different pictures found — try the Free tab or other words' : undefined } : x));
    } catch (e: any) { setRows(rs => rs.map((x, k) => k === i ? { ...x, busy: false, note: e.message || 'Recheck failed' } : x)); }
  };

  const apply = async () => {
    setPhase('saving');
    const picked = rows.filter(r => r.picked && r.options[r.chosen]);
    let ok = 0, failed = 0; const updated: Product[] = [];
    for (let i = 0; i < picked.length; i++) {
      const r = picked[i];
      setProgress({ done: i, total: picked.length, label: r.product.name });
      try { updated.push((await applyHdImage(r.product, r.options[r.chosen].url, keepOld)).product); ok++; }
      catch { failed++; }
      setSaveInfo({ ok, failed });
    }
    onApplied(updated);
    setPhase('done');
  };

  const setRow = (i: number, patch: Partial<HdRow>) => setRows(rs => rs.map((r, k) => k === i ? { ...r, ...patch } : r));
  const pickedCount = rows.filter(r => r.picked && r.options[r.chosen]).length;
  const busy = phase === 'working' || phase === 'saving';

  return createPortal(
    <div className="fixed inset-0 z-[110] bg-black/60 flex items-center justify-center p-4" onClick={() => !busy && onClose()}>
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-4xl max-h-[92vh] flex flex-col" onClick={e => e.stopPropagation()}>
        <div className="p-4 border-b border-gray-100 flex items-start justify-between gap-3">
          <div>
            <p className="text-sm font-black uppercase tracking-widest text-gray-800 flex items-center gap-2"><ImagePlus className="w-4 h-4 text-[#FA5600]" /> Find high-resolution pictures</p>
            <p className="text-[11px] text-gray-400 mt-0.5">Searches for a better picture for each product. Nothing changes until you review and press Apply.</p>
          </div>
          <button onClick={onClose} disabled={busy} className="text-gray-400 hover:text-gray-700 text-lg leading-none disabled:opacity-40">✕</button>
        </div>

        <div className="p-4 overflow-y-auto flex-1 space-y-3">
          {error && (
            <div className={`rounded-xl p-3 text-xs border ${errorCode === 'NOT_CONFIGURED' ? 'bg-amber-50 border-amber-200 text-amber-800' : 'bg-red-50 border-red-200 text-red-600'}`}>
              {error}{errorCode === 'NOT_CONFIGURED' && <p className="mt-1 text-[11px]">Add SERPER_API_KEY (serper.dev) or SERPAPI_API_KEY (serpapi.com) in your server settings, then redeploy.</p>}
            </div>
          )}

          {phase === 'setup' && (
            <>
              <div className="flex gap-1.5 border-b border-gray-200">
                {([['all', 'All products', allList.length], ['noimg', 'No picture · active', noImgList.length]] as const).map(([key, label, n]) => (
                  <button key={key} onClick={() => setTab(key)}
                    className={`px-4 py-2 text-xs font-black uppercase tracking-widest rounded-t-xl border-b-2 -mb-px transition ${tab === key ? 'border-[#FA5600] text-[#FA5600] bg-orange-50/60' : 'border-transparent text-gray-400 hover:text-gray-600'}`}>
                    {label} <span className={`ml-1 px-1.5 py-0.5 rounded-full text-[10px] ${tab === key ? 'bg-[#FA5600] text-white' : 'bg-gray-100 text-gray-500'}`}>{n}</span>
                  </button>
                ))}
              </div>
              {tab === 'all' ? (
                <div className="bg-orange-50 border border-orange-200 rounded-xl p-3 text-xs text-gray-700">
                  <p className="font-black">{allList.length} product{allList.length === 1 ? '' : 's'} in the current list</p>
                  <p className="mt-1 text-gray-500">Products whose picture is already large enough are skipped automatically (see the size setting below). Use the page filters (category, search, no-image…) first to choose which products to process.</p>
                </div>
              ) : (
                <div className="bg-orange-50 border border-orange-200 rounded-xl p-3 text-xs text-gray-700 space-y-2">
                  <p className="font-black">{noImgList.length} product{noImgList.length === 1 ? '' : 's'} with no picture{onlyActive && hasStockData ? ' that are active' : ''}</p>
                  <p className="text-gray-500">Only products with <b>no picture at all</b> are listed, so you never have to skip past products that already have one.</p>
                  <label className="flex items-start gap-2 cursor-pointer text-gray-700">
                    <input type="checkbox" checked={onlyActive} onChange={e => setOnlyActive(e.target.checked)} className="mt-0.5 accent-[#FA5600]" />
                    <span><b>Only active products</b> — in stock, reserved, or with stock activity recorded (hidden products are left out). Untick to include every product with no picture.</span>
                  </label>
                  {!hasStockData && <p className="text-[11px] text-amber-700 font-bold">Stock information is not loaded in this list, so every product with no picture is shown.</p>}
                </div>
              )}
              <label className="text-xs font-bold text-gray-600 space-y-1 block">
                <span>How do you want to find pictures?</span>
                <select value={mode} onChange={e => setMode(e.target.value as 'free' | 'auto')} className="w-full border-2 border-gray-200 rounded-xl px-3 py-2 text-sm font-bold">
                  <option value="free">Free — I pick each picture myself (no search service, no cost)</option>
                  <option value="auto">Automatic search (works with a free search plan)</option>
                </select>
              </label>
              {mode === 'free' && <p className="text-[11px] text-gray-500 bg-gray-50 rounded-xl p-2.5">For each product that needs a better picture, you open Google Images, copy the picture you like and paste it here. One click then saves it. Products that already have a large picture are skipped.</p>}
              <div className={`grid gap-3 ${tab === 'all' ? 'sm:grid-cols-2' : ''}`}>
                {tab === 'all' && <label className="text-xs font-bold text-gray-600 space-y-1 block">
                  <span>Skip products whose picture is already at least</span>
                  <select value={skipAbove} onChange={e => setSkipAbove(Number(e.target.value))} className="w-full border-2 border-gray-200 rounded-xl px-3 py-2 text-sm font-bold">
                    <option value={600}>600 px</option><option value={800}>800 px (recommended)</option><option value={1000}>1000 px</option><option value={1200}>1200 px</option><option value={0}>Don't skip — look for every product</option>
                  </select>
                </label>}
                <label className="text-xs font-bold text-gray-600 space-y-1 block">
                  <span>Process at most</span>
                  <select value={maxCount} onChange={e => setMaxCount(Number(e.target.value))} className="w-full border-2 border-gray-200 rounded-xl px-3 py-2 text-sm font-bold">
                    <option value={20}>20 products</option><option value={50}>50 products</option><option value={100}>100 products</option><option value={200}>200 products</option>
                  </select>
                </label>
              </div>
              <label className="flex items-center gap-2 text-xs text-gray-600 cursor-pointer"><input type="checkbox" checked={keepOld} onChange={e => setKeepOld(e.target.checked)} className="accent-[#FA5600]" /> Keep each old picture as an extra image</label>
                {mode === 'auto' && <SearchCredits />}
              {mode === 'auto' && <p className="text-[11px] text-gray-400">Your supplier's own photo is tried first and costs nothing. If there is none, one picture-search credit from your search provider is used (and each Recheck uses one more; repeated searches are remembered and cost nothing). The AI then checks every picture against the product and shows a match score — tick only the ones that are right. Products that already have a large enough picture are skipped without using a credit.</p>}
            </>
          )}

          {(phase === 'working' || phase === 'saving') && (
            <div className="py-8 text-center">
              <Loader2 className="w-7 h-7 text-[#FA5600] mx-auto mb-3 animate-spin" />
              <p className="text-sm font-black text-gray-700">{phase === 'saving' ? 'Applying pictures…' : progress.label} {progress.total ? `(${progress.done}/${progress.total})` : ''}</p>
              <div className="w-full bg-gray-100 rounded-full h-2.5 mt-3"><div className="bg-[#FA5600] h-2.5 rounded-full transition-all" style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%` }} /></div>
            </div>
          )}

          {phase === 'review' && (
            <>
              <div className="flex items-center justify-between flex-wrap gap-2">
                <p className="text-xs font-black text-gray-600">{rows.length} checked · {pickedCount} selected to apply</p>
                <div className="flex gap-2">
                  <button onClick={() => setRows(rs => rs.map(r => ({ ...r, picked: r.options.length > 0 })))} className="text-[10px] font-black uppercase px-2.5 py-1.5 rounded-lg bg-gray-100 text-gray-600">Select all</button>
                  <button onClick={() => setRows(rs => rs.map(r => ({ ...r, picked: false })))} className="text-[10px] font-black uppercase px-2.5 py-1.5 rounded-lg bg-gray-100 text-gray-600">Select none</button>
                </div>
              </div>
              {rows.length === 0 && <p className="text-xs text-gray-400 text-center py-8">Nothing needed a better picture — every product already has a large enough one.</p>}
              {rows.map((r, i) => {
                const ch = r.options[r.chosen];
                return (
                  <div key={r.product._id} className={`border rounded-xl p-3 flex gap-3 items-start ${r.picked ? 'border-[#FA5600]/40 bg-orange-50/30' : 'border-gray-200'}`}>
                    <input type="checkbox" checked={r.picked} disabled={!ch} onChange={() => setRow(i, { picked: !r.picked })} className="mt-1 w-4 h-4 accent-[#FA5600] shrink-0" />
                    <div className="w-16 shrink-0 text-center">
                      {getImg(r.product) ? <img src={getImg(r.product)!} alt="" className="w-16 h-16 rounded-lg object-cover border border-gray-200" /> : <div className="w-16 h-16 rounded-lg bg-gray-100" />}
                      <p className="text-[9px] text-gray-400 mt-1">Now: {r.cur ? sizeLabel(r.cur.w, r.cur.h) : 'none'}</p>
                    </div>
                    <span className="text-gray-300 mt-6">→</span>
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-black text-gray-800 truncate">{r.product.name}</p>
                      {r.options.length === 0 ? <p className="text-[11px] text-gray-400 mt-1">{r.note || 'No picture found'}</p> : (
                        <div className="flex gap-2 mt-1.5 flex-wrap">
                          {r.options.map((c, k) => (
                            <button key={c.url} onClick={() => setRow(i, { chosen: k, picked: true })}
                              className={`w-20 text-left rounded-lg overflow-hidden border-2 ${k === r.chosen ? 'border-[#FA5600]' : 'border-gray-200 hover:border-gray-400'}`}>
                              <img src={c.thumb || c.url} alt="" className="w-20 h-20 object-cover" onError={e => { const t = e.currentTarget; if (t.src !== c.url) t.src = c.url; }} />
                              <p className="text-[9px] font-black text-gray-600 px-1 py-0.5">{sizeLabel(c.width, c.height)}</p>
                              <div className="px-1 pb-1 max-w-[80px]"><AiBadge c={c} /></div>
                            </button>
                          ))}
                        </div>
                      )}
                      <div className="flex items-center gap-2 mt-1.5">
                        <button onClick={() => recheckRow(i)} disabled={r.busy}
                          className="px-2.5 py-1 bg-gray-900 text-white text-[10px] font-black uppercase tracking-widest rounded-lg hover:bg-gray-700 disabled:opacity-50">{r.busy ? 'Searching…' : `↻ Not right? Recheck${r.attempt ? ` (round ${r.attempt + 1})` : ''}`}</button>
                        {r.options.length > 0 && r.note && <span className="text-[10px] text-gray-400">{r.note}</span>}
                      </div>
                    </div>
                  </div>
                );
              })}
            </>
          )}

          {phase === 'queue' && queue[qIdx] && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <p className="text-xs font-black text-gray-600">Product {qIdx + 1} of {queue.length} · {saveInfo.ok} replaced</p>
                <div className="flex gap-2">
                  <button onClick={() => (qIdx + 1 >= queue.length ? setPhase('done') : setQIdx(i => i + 1))} className="text-[10px] font-black uppercase px-3 py-1.5 rounded-lg bg-gray-100 text-gray-600 hover:bg-gray-200">Skip this one</button>
                  <button onClick={() => setPhase('done')} className="text-[10px] font-black uppercase px-3 py-1.5 rounded-lg bg-gray-100 text-gray-600 hover:bg-gray-200">Finish</button>
                </div>
              </div>
              <div className="flex items-center gap-3 bg-gray-50 rounded-xl p-2.5">
                {getImg(queue[qIdx]) ? <img src={getImg(queue[qIdx])!} alt="" className="w-14 h-14 rounded-lg object-cover border border-gray-200" /> : <div className="w-14 h-14 rounded-lg bg-gray-200" />}
                <p className="text-sm font-black text-gray-900">{queue[qIdx].name}</p>
              </div>
              <FreePicturePanel key={queue[qIdx]._id} product={queue[qIdx]}
                onTextSaved={(p) => { onApplied([p]); setQueue(q => q.map(x => x._id === p._id ? { ...x, name: p.name, description: p.description } : x)); }}
                onApplied={(p) => { onApplied([p]); setSaveInfo(s => ({ ...s, ok: s.ok + 1 })); setTimeout(() => (qIdx + 1 >= queue.length ? setPhase('done') : setQIdx(i => i + 1)), 900); }} />
            </div>
          )}

          {phase === 'done' && (
            <div className="py-8 text-center">
              <Check className="w-9 h-9 text-green-600 mx-auto mb-2" />
              <p className="text-sm font-black text-gray-800">{saveInfo.ok} picture{saveInfo.ok === 1 ? '' : 's'} replaced</p>
              {saveInfo.failed > 0 && <p className="text-xs text-red-500 mt-1">{saveInfo.failed} could not be applied — try those one at a time.</p>}
            </div>
          )}
        </div>

        <div className="p-4 border-t border-gray-100 flex gap-2 justify-end">
          {phase === 'setup' && <button onClick={run} disabled={shownCount === 0} className="px-5 py-2.5 bg-[#FA5600] text-white font-black uppercase tracking-widest text-xs rounded-xl hover:bg-[#E04A00] disabled:opacity-50">{mode === 'free' ? 'Start' : 'Find pictures'}</button>}
          {phase === 'working' && <button onClick={() => { stopRef.current = true; }} className="px-5 py-2.5 border-2 border-gray-200 text-gray-600 font-black uppercase tracking-widest text-xs rounded-xl hover:border-red-400 hover:text-red-500">Stop and review what's found</button>}
          {phase === 'review' && <>
            <button onClick={onClose} className="px-4 py-2.5 border-2 border-gray-200 text-gray-600 font-black uppercase tracking-widest text-xs rounded-xl">Discard</button>
            <button onClick={apply} disabled={pickedCount === 0} className="px-5 py-2.5 bg-[#FA5600] text-white font-black uppercase tracking-widest text-xs rounded-xl hover:bg-[#E04A00] disabled:opacity-50">Apply {pickedCount} picture{pickedCount === 1 ? '' : 's'}</button>
          </>}
          {phase === 'done' && <button onClick={onClose} className="px-5 py-2.5 bg-[#FA5600] text-white font-black uppercase tracking-widest text-xs rounded-xl">Close</button>}
        </div>
      </div>
    </div>, document.body);
}

function ProductCard({ product, onEdit, onFindHd }: { product: Product; onEdit: () => void; onFindHd?: () => void }) {
  const img = getImg(product);
  const disc = discountPct(product);

  return (
    <div className="group bg-white rounded-2xl border border-gray-100 shadow-sm hover:shadow-md hover:border-orange-200 transition-all duration-200 overflow-hidden flex flex-col">
      {/* Image */}
      <div className="relative aspect-square bg-gray-50 overflow-hidden">
        {img ? (
          <img src={img} alt={product.name} onLoad={e => rememberSize(img, e.currentTarget.naturalWidth, e.currentTarget.naturalHeight)} className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300" />
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center gap-2 text-gray-300">
            <ImageIcon className="w-8 h-8" />
            <span className="text-[10px] font-black uppercase tracking-widest">No Image</span>
          </div>
        )}
        {disc > 0 && (
          <span className="absolute top-2 left-2 bg-[#FA5600] text-white text-[9px] font-black px-2 py-0.5 rounded-full uppercase tracking-widest">
            -{disc}%
          </span>
        )}
        {img && <QualityBadge url={img} className="absolute bottom-2 left-2 z-10" />}
            {product.localVideo && (
              <span title={`Video saved on this PC: ${product.localVideo.path}`}
                className="absolute bottom-2 right-2 z-10 bg-blue-600/90 text-white text-[9px] font-black px-2 py-0.5 rounded-full uppercase tracking-widest">🎬 On PC</span>
            )}
        {/* Edit button overlay */}
        <button
          onClick={onEdit}
          className="absolute inset-0 bg-black/0 group-hover:bg-black/30 transition-all duration-200 flex items-center justify-center">
          <span className="opacity-0 group-hover:opacity-100 transition-opacity duration-200 bg-white text-gray-900 text-xs font-black uppercase tracking-widest px-4 py-2 rounded-xl shadow-lg flex items-center gap-1.5">
            <Pencil className="w-3.5 h-3.5" /> Edit
          </span>
        </button>
        {/* Find a high-resolution picture */}
        {onFindHd && (
          <button type="button" title="Find a high-resolution picture" onClick={(e) => { e.stopPropagation(); e.preventDefault(); onFindHd(); }}
            className="absolute top-12 right-2 z-10 h-8 w-8 bg-white/95 hover:bg-[#FA5600] text-gray-700 hover:text-white rounded-full shadow-md flex items-center justify-center transition-colors">
            <ImagePlus className="w-4 h-4" />
          </button>
        )}
        {/* Download image(s) — named after the product; does not open edit */}
        {img && (
          <button
            type="button"
            title={getAllImages(product).length > 1 ? `Download ${getAllImages(product).length} images` : 'Download image'}
            onClick={(e) => { e.stopPropagation(); e.preventDefault(); downloadProductImages(product); }}
            className="absolute top-2 right-2 z-10 h-8 min-w-8 px-2 bg-white/95 hover:bg-[#FA5600] text-gray-700 hover:text-white rounded-full shadow-md flex items-center justify-center gap-1 transition-colors">
            <Download className="w-4 h-4" />
            {getAllImages(product).length > 1 && <span className="text-[10px] font-black">{getAllImages(product).length}</span>}
          </button>
        )}
      </div>

      {/* Info */}
      <div className="p-3 flex-1 flex flex-col justify-between gap-1">
        <div>
          <p className="text-xs font-black text-gray-900 line-clamp-2 leading-tight">{product.name}</p>
          <p className="text-[10px] text-gray-400 mt-0.5 font-bold">{product.category}{product.subcategory ? ` › ${product.subcategory}` : ''}{product.ageGroups?.length ? ` · 🎂 ${ageLabelOf(product.ageGroups)}` : ''}</p>
        </div>
        <div className="flex items-center justify-between mt-1">
          <div>
            {hasDiscount(product) ? (
              <div className="flex items-center gap-1.5">
                <span className="text-sm font-black text-[#FA5600]">{fmt(product.discountedPrice)}</span>
                <span className="text-[10px] text-gray-400 line-through">{fmt(product.originalPrice)}</span>
              </div>
            ) : (
              <span className="text-sm font-black text-gray-900">{fmt(product.originalPrice)}</span>
            )}
          </div>
          <button
            onClick={onEdit}
            className="w-7 h-7 bg-orange-50 hover:bg-[#FA5600] rounded-xl flex items-center justify-center transition-colors group/btn">
            <Pencil className="w-3.5 h-3.5 text-[#FA5600] group-hover/btn:text-white transition-colors" />
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Edit Modal ───────────────────────────────────────────────────────────────

function EditModal({
  product,
  categories,
  onClose,
  onSaved,
  onDeleted,
}: {
  product: Product;
  categories: any[];
  onClose: () => void;
  onSaved: (updated: Product) => void;
  onDeleted: (id: string) => void;
}) {
  const [formData, setFormData] = useState<EditState>({
    name: product.name || '',
    originalPrice: String(product.originalPrice || ''),
    discountedPrice: String(product.discountedPrice || ''),
    category: product.category || '',
    subcategory: product.subcategory || '',
    ageGroups: Array.isArray(product.ageGroups) ? product.ageGroups : [],
    description: product.description || '',
    videoUrl: product.videoUrl || '',
  });

  const [existingImageUrls, setExistingImageUrls] = useState<string[]>(
    product.imageUrls?.length ? product.imageUrls : product.imageUrl ? [product.imageUrl] : []
  );
  const [imageFiles, setImageFiles] = useState<(File | null)[]>([null, null, null]);
  const [imagePreviews, setImagePreviews] = useState<(string | null)[]>([null, null, null]);
  const [subcategories, setSubcategories] = useState<any[]>([]);
  const [uploading, setUploading] = useState(false);
  const [videoUrlError, setVideoUrlError] = useState('');
  const [embedUrl, setEmbedUrl] = useState<string | null>(
    product.videoUrl ? (getEmbedUrl(product.videoUrl) || (isDirectVideo(product.videoUrl) ? product.videoUrl : null)) : null
  );
  const [saveSuccess, setSaveSuccess] = useState(false);
  // Auto-expand if product already has images or video
  const [showMore, setShowMore] = useState(
    !!(product.imageUrls?.length || product.imageUrl || product.videoUrl)
  );

  const imageInputRefs = [useRef<HTMLInputElement>(null), useRef<HTMLInputElement>(null), useRef<HTMLInputElement>(null)];

  // ── Add a picture by link, or paste a copied picture (Ctrl+V) ──
  const [imgLink, setImgLink] = useState('');
  const [linkBusy, setLinkBusy] = useState(false);
  const [imgMsg, setImgMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const addImageFromLink = async () => {
    const link = imgLink.trim();
    if (!link) return;
    setLinkBusy(true); setImgMsg(null);
    try {
      const res = await fetch('/api/products?imageFromLink=true', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: link, name: formData.name || 'toy', clean: false }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.imageUrl) throw new Error(data.error || 'Could not use that link');
      setExistingImageUrls(prev => [...prev, data.imageUrl]);
      setImgLink(''); setShowMore(true);
      setImgMsg({ ok: true, text: 'Picture added — press Save to keep it.' });
    } catch (e: any) {
      setImgMsg({ ok: false, text: e.message || 'Something went wrong' });
    } finally {
      setLinkBusy(false);
    }
  };

  // Shrink big screenshots before they are uploaded on Save
  const shrinkPasted = (file: File): Promise<File> => new Promise(resolve => {
    const url = URL.createObjectURL(file); const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * scale); c.height = Math.round(img.naturalHeight * scale);
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
      c.toBlob(b => resolve(b ? new File([b], 'pasted.jpg', { type: 'image/jpeg' }) : file), 'image/jpeg', 0.9);
    };
    img.onerror = () => { URL.revokeObjectURL(url); resolve(file); };
    img.src = url;
  });

  const addPastedImage = async (file: File) => {
    const slot = imageFiles.findIndex(f => !f);
    if (slot === -1) { setImgMsg({ ok: false, text: 'All 3 "Add New Images" slots are full — remove one first.' }); return; }
    const small = await shrinkPasted(file);
    setImageFiles(prev => { const n = [...prev]; n[slot] = small; return n; });
    setImagePreviews(prev => { const n = [...prev]; n[slot] = URL.createObjectURL(small); return n; });
    setShowMore(true);
    setImgMsg({ ok: true, text: 'Pasted picture added — press Save to keep it.' });
  };

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const file = Array.from(e.clipboardData?.items || []).find(i => i.kind === 'file' && i.type.startsWith('image/'))?.getAsFile();
      if (file) { e.preventDefault(); addPastedImage(file); }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [imageFiles]);

  const parentCategories = categories.filter((c: any) => !c.parentId);

  useEffect(() => {
    if (!formData.category) { setSubcategories([]); return; }
    const sel = categories.find((c: any) => c.name === formData.category);
    if (sel) setSubcategories(categories.filter((c: any) => c.parentId === String(sel._id)));
    else setSubcategories([]);
  }, [formData.category, categories]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
    const { name, value } = e.target;
    setFormData(prev => ({ ...prev, [name]: value, ...(name === 'category' ? { subcategory: '' } : {}) }));
    if (name === 'videoUrl') { setVideoUrlError(''); setEmbedUrl(null); }
  };

  const handleImageChange = (index: number, e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const nf = [...imageFiles]; const np = [...imagePreviews];
      nf[index] = file; np[index] = URL.createObjectURL(file);
      setImageFiles(nf); setImagePreviews(np);
    }
  };

  const removeNewImage = (index: number) => {
    const nf = [...imageFiles]; const np = [...imagePreviews];
    nf[index] = null; np[index] = null;
    setImageFiles(nf); setImagePreviews(np);
    if (imageInputRefs[index].current) imageInputRefs[index].current!.value = '';
  };

  const removeExistingImage = (index: number) => {
    const updated = [...existingImageUrls]; updated.splice(index, 1);
    setExistingImageUrls(updated);
  };

  const handlePreviewVideo = () => {
    const url = formData.videoUrl.trim();
    if (!url) { setVideoUrlError('Please enter a video URL first.'); return; }
    const embed = getEmbedUrl(url) || (isDirectVideo(url) ? url : null);
    if (!embed) { setVideoUrlError('Could not embed this URL. Supported: YouTube, Facebook, Instagram, TikTok, or a direct video file (.mp4).'); return; }
    setVideoUrlError('');
    setEmbedUrl(embed);
  };

  const uploadImage = async (file: File): Promise<string> => {
    const res = await fetch('/api/upload', { method: 'POST', body: file, headers: { 'Content-Type': file.type } });
    const data = await res.json();
    if (!data.url) throw new Error('Upload failed');
    return data.url;
  };

  const handleSave = async () => {
    if (!formData.name || !formData.originalPrice || !formData.category) {
      alert('Please fill in Name, Category and Original Price.');
      return;
    }
    if (formData.videoUrl && !getEmbedUrl(formData.videoUrl) && !isDirectVideo(formData.videoUrl)) {
      setVideoUrlError('Could not embed this URL.');
      return;
    }
    setUploading(true);
    try {
      const newUrls: string[] = [];
      for (let i = 0; i < imageFiles.length; i++) {
        if (imageFiles[i]) newUrls.push(await uploadImage(imageFiles[i]!));
      }
      const allImageUrls = [...existingImageUrls, ...newUrls];
      const res = await fetch('/api/products', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: product._id,
          ...formData,
          imageUrl: allImageUrls[0] || '',
          imageUrls: allImageUrls,
        }),
      });
      if (!res.ok) throw new Error('Failed to update');
      const updated: Product = { ...product, ...formData, imageUrl: allImageUrls[0] || '', imageUrls: allImageUrls };
      setSaveSuccess(true);
      setTimeout(() => { setSaveSuccess(false); onSaved(updated); }, 1000);
    } catch {
      alert('Failed to update product. Please try again.');
    } finally {
      setUploading(false);
    }
  };

  const handleDelete = async () => {
    if (!confirm(`Delete "${product.name}"? This cannot be undone.`)) return;
    try {
      const res = await fetch('/api/products', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: product._id }),
      });
      if (!res.ok) throw new Error('Failed to delete');
      onDeleted(product._id);
    } catch {
      alert('Failed to delete product.');
    }
  };

  const img = getImg(product);

  return createPortal(
    <div className="fixed inset-0 z-[100] flex">
      {/* Backdrop */}
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />

      {/* Panel */}
      <div className="relative ml-auto h-full w-full max-w-xl bg-white shadow-2xl flex flex-col overflow-hidden animate-slide-in">

        {/* Header */}
        <div className="flex items-center gap-3 px-5 py-4 border-b border-gray-100 shrink-0">
          {img && (
            <img src={img} alt={product.name} className="w-10 h-10 rounded-xl object-cover border border-gray-200 shrink-0" />
          )}
          <div className="flex-1 min-w-0">
            <p className="text-xs font-black uppercase tracking-widest text-[#FA5600]">Editing Product</p>
            <p className="text-sm font-black text-gray-900 truncate">{product.name}</p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button onClick={handleDelete} className="w-8 h-8 flex items-center justify-center rounded-xl hover:bg-red-50 text-red-400 hover:text-red-600 transition">
              <Trash2 className="w-4 h-4" />
            </button>
            <button onClick={onClose} className="w-8 h-8 flex items-center justify-center rounded-xl hover:bg-gray-100 text-gray-500 transition">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-5 py-5 space-y-5">

          {/* Name */}
          <div>
            <label className="block text-[10px] font-black uppercase tracking-widest text-gray-500 mb-1.5">Product Name *</label>
            <input type="text" name="name" value={formData.name} onChange={handleChange}
              className="w-full border-2 border-gray-200 rounded-xl p-3 text-sm font-bold focus:border-[#FA5600] outline-none transition" />
          </div>

          {/* Category / Subcategory */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[10px] font-black uppercase tracking-widest text-gray-500 mb-1.5">Category *</label>
              <select name="category" value={formData.category} onChange={handleChange}
                className="w-full border-2 border-gray-200 rounded-xl p-3 text-sm font-bold focus:border-[#FA5600] outline-none transition bg-white">
                <option value="">Select</option>
                {parentCategories.map((cat: any) => <option key={cat._id} value={cat.name}>{cat.name}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-black uppercase tracking-widest text-gray-500 mb-1.5">Subcategory</label>
              <select name="subcategory" value={formData.subcategory} onChange={handleChange}
                disabled={subcategories.length === 0}
                className="w-full border-2 border-gray-200 rounded-xl p-3 text-sm font-bold focus:border-[#FA5600] outline-none transition bg-white disabled:bg-gray-50 disabled:text-gray-400">
                <option value="">{subcategories.length === 0 ? 'None' : 'Select'}</option>
                {subcategories.map((sub: any) => <option key={sub._id} value={sub.name}>{sub.name}</option>)}
              </select>
            </div>
          </div>

          {/* Age group (customers can filter the shop by this) */}
          <div>
            <label className="block text-[10px] font-black uppercase tracking-widest text-gray-500 mb-1.5">Age Group <span className="normal-case font-bold text-gray-400">(tick all that suit — shown as a shop filter)</span></label>
            <AgeChips value={formData.ageGroups} onChange={v => setFormData(prev => ({ ...prev, ageGroups: v }))} />
          </div>

          {/* Prices */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[10px] font-black uppercase tracking-widest text-gray-500 mb-1.5">Original Price *</label>
              <input type="number" name="originalPrice" value={formData.originalPrice} onChange={handleChange}
                onBlur={e => setFormData(prev => ({ ...prev, originalPrice: roundToNearest5(e.target.value) }))}
                className="w-full border-2 border-gray-200 rounded-xl p-3 text-sm font-bold focus:border-[#FA5600] outline-none transition" />
            </div>
            <div>
              <label className="block text-[10px] font-black uppercase tracking-widest text-gray-500 mb-1.5">Discounted Price</label>
              <input type="number" name="discountedPrice" value={formData.discountedPrice} onChange={handleChange}
                onBlur={e => setFormData(prev => ({ ...prev, discountedPrice: roundToNearest5(e.target.value) }))}
                className="w-full border-2 border-gray-200 rounded-xl p-3 text-sm font-bold focus:border-[#FA5600] outline-none transition" />
            </div>
          </div>

          {/* Description */}
          <div>
            <label className="block text-[10px] font-black uppercase tracking-widest text-gray-500 mb-1.5">Description</label>
            <textarea name="description" value={formData.description} onChange={handleChange} rows={3}
              className="w-full border-2 border-gray-200 rounded-xl p-3 text-sm font-bold focus:border-[#FA5600] outline-none transition resize-none" />
          </div>

          {/* Collapsible: Images + Video */}
          <div className="border-2 border-gray-100 rounded-xl overflow-hidden">
            <button
              onClick={() => setShowMore(v => !v)}
              className="w-full flex items-center justify-between px-4 py-3 bg-gray-50 hover:bg-gray-100 transition text-left">
              <span className="text-[10px] font-black uppercase tracking-widest text-gray-500">
                Images & Video
                {(existingImageUrls.length > 0 || imageFiles.some(Boolean) || formData.videoUrl) && (
                  <span className="ml-2 bg-[#FA5600] text-white text-[8px] px-1.5 py-0.5 rounded-full">✓</span>
                )}
              </span>
              <ChevronDown className={`w-4 h-4 text-gray-400 transition-transform ${showMore ? 'rotate-180' : ''}`} />
            </button>

            {showMore && (
              <div className="px-4 py-4 space-y-4">

                {/* Existing Images */}
                {existingImageUrls.length > 0 && (
                  <div>
                    <label className="block text-[10px] font-black uppercase tracking-widest text-gray-500 mb-2">Current Images</label>
                    <div className="flex gap-2 flex-wrap">
                      {existingImageUrls.map((url, i) => (
                        <div key={i} className="relative w-20 h-20 rounded-xl border-2 border-gray-200 overflow-hidden group/img">
                          <img src={url} alt={`Image ${i + 1}`} className="w-full h-full object-cover" />
                          <button onClick={() => removeExistingImage(i)}
                            className="absolute inset-0 bg-black/0 group-hover/img:bg-black/40 transition flex items-center justify-center">
                            <X className="w-4 h-4 text-white opacity-0 group-hover/img:opacity-100 transition" />
                          </button>
                          <button type="button" title="Download this image"
                            onClick={(e) => { e.stopPropagation(); downloadImage(url, existingImageUrls.length > 1 ? `${safeFileName(product.name)}-${i + 1}` : safeFileName(product.name)); }}
                            className="absolute top-1 left-1 z-10 w-6 h-6 bg-white/90 hover:bg-[#FA5600] text-gray-700 hover:text-white rounded-full shadow flex items-center justify-center transition-colors">
                            <Download className="w-3 h-3" />
                          </button>
                          {i === 0 && (
                            <span className="absolute bottom-0 left-0 right-0 bg-[#FA5600] text-white text-[8px] font-black text-center py-0.5 uppercase tracking-widest">Main</span>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Add New Images */}
                <div>
                  <label className="block text-[10px] font-black uppercase tracking-widest text-gray-500 mb-2">
                    Add New Images <span className="text-gray-400 normal-case font-bold tracking-normal">(up to 3)</span>
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    {[0, 1, 2].map((index) => (
                      <div key={index}>
                        <div onClick={() => imageInputRefs[index].current?.click()}
                          className="cursor-pointer border-2 border-dashed border-gray-200 rounded-xl text-center hover:border-[#FA5600] hover:bg-orange-50/50 transition aspect-square flex items-center justify-center relative overflow-hidden">
                          {imagePreviews[index] ? (
                            <>
                              <img src={imagePreviews[index]!} alt="" className="w-full h-full object-cover" />
                              <button onClick={(e) => { e.stopPropagation(); removeNewImage(index); }}
                                className="absolute top-1 right-1 bg-red-500 text-white rounded-full w-5 h-5 flex items-center justify-center shadow hover:bg-red-600">
                                <X className="w-2.5 h-2.5" />
                              </button>
                            </>
                          ) : (
                            <div className="flex flex-col items-center gap-1">
                              <Upload className="w-5 h-5 text-gray-300" />
                              <p className="text-[9px] text-gray-400 font-black uppercase">Add</p>
                            </div>
                          )}
                        </div>
                        <input ref={imageInputRefs[index]} type="file" accept="image/png,image/jpeg,image/webp"
                          onChange={(e) => handleImageChange(index, e)} className="hidden" />
                      </div>
                    ))}
                  </div>
                  <p className="text-[10px] text-gray-400 mt-1.5">⭐ First image is main display image</p>

                  {/* Add by link / paste */}
                  <div className="mt-3 space-y-1.5">
                    <label className="block text-[10px] font-black uppercase tracking-widest text-gray-500">Add image by link</label>
                    <div className="flex gap-2">
                      <input type="url" value={imgLink} onChange={e => setImgLink(e.target.value)} disabled={linkBusy}
                        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addImageFromLink(); } }}
                        placeholder="Paste an image link (or product page link)"
                        className="flex-1 border-2 border-gray-200 focus:border-[#FA5600] rounded-xl px-3 py-2 text-xs font-bold outline-none transition" />
                      <button type="button" onClick={addImageFromLink} disabled={linkBusy || !imgLink.trim()}
                        className="px-3 py-2 bg-[#FA5600] text-white text-[10px] font-black uppercase tracking-widest rounded-xl disabled:opacity-50">
                        {linkBusy ? 'Adding…' : 'Add'}
                      </button>
                    </div>
                    <p className="text-[10px] text-gray-400">Or copy a picture anywhere and press <b>Ctrl+V</b> in this window to paste it into the next free slot above.</p>
                    {imgMsg && <p className={`text-[11px] font-bold ${imgMsg.ok ? 'text-green-600' : 'text-red-500'}`}>{imgMsg.text}</p>}
                  </div>
                </div>

                {product.localVideo && <LocalVideoInfo video={product.localVideo} />}

                {/* Video URL */}
                <div>
                  <label className="block text-[10px] font-black uppercase tracking-widest text-gray-500 mb-1.5">
                    Product Video URL <span className="text-gray-400 normal-case font-bold tracking-normal">(Optional)</span>
                  </label>
                  <div className="flex gap-2">
                    <input type="url" name="videoUrl" value={formData.videoUrl} onChange={handleChange}
                      placeholder="YouTube, Facebook, Instagram, TikTok or a video file (.mp4)..."
                      className={`flex-1 border-2 rounded-xl p-3 text-sm font-bold outline-none transition ${videoUrlError ? 'border-red-400' : 'border-gray-200 focus:border-[#FA5600]'}`} />
                    <button onClick={handlePreviewVideo}
                      className="shrink-0 bg-gray-100 hover:bg-[#FA5600] hover:text-white text-gray-600 text-xs font-black px-3 rounded-xl transition uppercase tracking-widest">
                      Preview
                    </button>
                  </div>
                  {videoUrlError && <p className="text-red-500 text-xs mt-1 font-bold">{videoUrlError}</p>}
                  {embedUrl && (
                    <div className="mt-3 rounded-xl overflow-hidden border border-gray-200 bg-black">
                      <div className="bg-gray-800 text-white text-[10px] px-3 py-1.5 flex items-center justify-between font-black uppercase tracking-widest">
                        <span>📺 Preview</span>
                        <button onClick={() => { setEmbedUrl(null); setFormData(f => ({ ...f, videoUrl: '' })); }} className="text-gray-400 hover:text-white">✕</button>
                      </div>
                      {isDirectVideo(embedUrl) ? (
                        <video src={embedUrl} controls loop playsInline className="w-full max-h-[420px] bg-black" />
                      ) : (
                        <div className="relative w-full" style={{ paddingTop: '56.25%' }}>
                          <iframe src={embedUrl} className="absolute top-0 left-0 w-full h-full"
                            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                            allowFullScreen frameBorder="0" />
                        </div>
                      )}
                    </div>
                  )}
                </div>

              </div>
            )}
          </div>

        </div>

        {/* Footer Buttons */}
        <div className="px-5 py-4 border-t border-gray-100 flex gap-3 shrink-0 bg-white">
          <button onClick={onClose}
            className="flex-1 bg-gray-100 text-gray-700 font-black py-3 rounded-xl hover:bg-gray-200 transition text-sm uppercase tracking-widest">
            Cancel
          </button>
          <button onClick={handleSave} disabled={uploading}
            className={`flex-1 font-black py-3 rounded-xl transition text-sm uppercase tracking-widest flex items-center justify-center gap-2 disabled:opacity-60
              ${saveSuccess ? 'bg-green-500 text-white' : 'bg-[#FA5600] hover:bg-[#E04A00] text-white shadow-lg shadow-orange-200'}`}>
            {uploading ? (
              <><span className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin" /> Saving...</>
            ) : saveSuccess ? (
              <><Check className="w-4 h-4" /> Saved!</>
            ) : (
              '💾 Save Changes'
            )}
          </button>
        </div>
      </div>

      <style>{`
        @keyframes slideIn {
          from { transform: translateX(100%); opacity: 0; }
          to { transform: translateX(0); opacity: 1; }
        }
        .animate-slide-in { animation: slideIn 0.25s cubic-bezier(0.16, 1, 0.3, 1); }
      `}</style>
    </div>,
    document.body
  );
}

// ─── Main Component ───────────────────────────────────────────────────────────

// ─── Dedupe Modal ────────────────────────────────────────────────────────────
// Preview → pick which copy to keep per group → confirm → delete.
// Preview: GET /api/products?dedupe=preview
// Delete:  POST /api/products?dedupeConfirm=true  body: { ids: string[] }

interface DedupeProduct {
  _id: string;
  name: string;
  category?: string;
  subcategory?: string;
  image?: string;
  imageUrl?: string;
  imageUrls?: string[];
  originalPrice?: number | string;
  discountedPrice?: number | string;
  description?: string;
  createdAt?: string;
  score: number;
}

interface DedupeGroup {
  name: string;
  category: string;
  count: number;
  recommendedKeepId: string;
  products: DedupeProduct[];
}

function DedupeProductCard({ product, isKeep, onClick }: { product: DedupeProduct; isKeep: boolean; onClick: () => void }) {
  const img = product.imageUrl || product.image || product.imageUrls?.[0] || null;
  const price = Number(product.discountedPrice || product.originalPrice) || 0;
  const missingImage = !img;
  const missingDesc = !product.description || !product.description.trim();

  return (
    <button
      type="button"
      onClick={onClick}
      className={`text-left rounded-xl border-2 p-2 w-32 shrink-0 transition
        ${isKeep ? 'border-green-400 bg-green-50' : 'border-gray-200 bg-white hover:border-red-300'}`}>
      <div className="relative aspect-square rounded-lg overflow-hidden bg-gray-100 mb-1.5">
        {img ? (
          <img src={img} alt={product.name} className="w-full h-full object-cover" />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-gray-300">
            <ImageIcon className="w-5 h-5" />
          </div>
        )}
        <span className={`absolute top-1 left-1 text-[8px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded-full
          ${isKeep ? 'bg-green-500 text-white' : 'bg-gray-900/70 text-white'}`}>
          {isKeep ? 'Keep' : 'Delete'}
        </span>
      </div>
      <p className="text-[11px] font-black text-gray-900 truncate">{product.name}</p>
      <p className="text-[10px] font-bold text-gray-500">{price > 0 ? `₹${price.toLocaleString('en-IN')}` : 'No price'}</p>
      {(missingImage || missingDesc) && (
        <div className="flex flex-wrap gap-1 mt-1">
          {missingImage && <span className="text-[8px] font-bold text-red-500 bg-red-50 px-1 rounded">No image</span>}
          {missingDesc && <span className="text-[8px] font-bold text-orange-500 bg-orange-50 px-1 rounded">No desc</span>}
        </div>
      )}
    </button>
  );
}

function DedupeModal({ onClose, onDeleted }: { onClose: () => void; onDeleted: (ids: string[]) => void }) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [groups, setGroups] = useState<DedupeGroup[]>([]);
  // groupIndex -> product _id currently selected to KEEP for that group
  const [selections, setSelections] = useState<Record<number, string>>({});
  const [running, setRunning] = useState(false);
  const [done, setDone] = useState<{ deletedCount: number } | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const r = await fetch('/api/products?dedupe=preview');
        const d = await r.json();
        if (cancelled) return;
        if (!r.ok || !d.success) throw new Error(d.error || 'Preview failed');
        const loadedGroups: DedupeGroup[] = d.groups || [];
        setGroups(loadedGroups);
        // default: keep whichever copy the backend recommends (most complete data)
        const initial: Record<number, string> = {};
        loadedGroups.forEach((g, i) => { initial[i] = g.recommendedKeepId; });
        setSelections(initial);
      } catch (e: any) {
        if (!cancelled) setError(e.message || 'Could not load duplicates.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const totalToDelete = groups.reduce((sum, g) => sum + (g.count - 1), 0);

  const handleConfirm = async () => {
    const idsToDelete = groups.flatMap((g, i) =>
      g.products.map(p => p._id).filter(id => id !== selections[i])
    );
    if (idsToDelete.length === 0) return;
    if (!confirm(`Delete ${idsToDelete.length} duplicate product${idsToDelete.length === 1 ? '' : 's'}? This cannot be undone.`)) return;

    setRunning(true);
    setError('');
    try {
      const r = await fetch('/api/products?dedupeConfirm=true', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: idsToDelete }),
      });
      const d = await r.json();
      if (!r.ok || !d.success) throw new Error(d.error || 'Delete failed');
      onDeleted(idsToDelete);
      setDone({ deletedCount: d.deletedCount ?? idsToDelete.length });
    } catch (e: any) {
      setError(e.message || 'Could not delete duplicates.');
    } finally {
      setRunning(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />
      <div className="relative w-full max-w-2xl bg-white rounded-2xl shadow-2xl flex flex-col max-h-[85vh] overflow-hidden">

        {/* Header */}
        <div className="flex items-center gap-3 px-5 py-4 border-b border-gray-100 shrink-0">
          <div className="w-9 h-9 rounded-xl bg-red-50 text-red-500 flex items-center justify-center shrink-0">
            <Copy className="w-4 h-4" />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-black text-gray-900">Remove Duplicate Products</p>
            <p className="text-xs text-gray-400 font-bold">Tap a card to choose which copy to keep</p>
          </div>
          <button onClick={onClose} className="w-8 h-8 flex items-center justify-center rounded-xl hover:bg-gray-100 text-gray-500 transition">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-5">
          {loading && (
            <div className="flex flex-col items-center justify-center py-10 gap-2 text-gray-400">
              <Loader2 className="w-6 h-6 animate-spin" />
              <p className="text-xs font-black uppercase tracking-widest">Scanning for duplicates...</p>
            </div>
          )}

          {!loading && error && (
            <div className="flex flex-col items-center justify-center py-10 gap-2 text-red-500 text-center">
              <AlertTriangle className="w-6 h-6" />
              <p className="text-sm font-bold">{error}</p>
            </div>
          )}

          {!loading && !error && done && (
            <div className="flex flex-col items-center justify-center py-10 gap-2 text-center">
              <div className="w-12 h-12 rounded-full bg-green-50 text-green-500 flex items-center justify-center">
                <Check className="w-6 h-6" />
              </div>
              <p className="text-sm font-black text-gray-900">Removed {done.deletedCount} duplicate{done.deletedCount === 1 ? '' : 's'}</p>
              <p className="text-xs text-gray-400 font-bold">The copy you picked for each product was kept.</p>
            </div>
          )}

          {!loading && !error && !done && groups.length === 0 && (
            <div className="flex flex-col items-center justify-center py-10 gap-2 text-center text-gray-400">
              <Check className="w-6 h-6" />
              <p className="text-sm font-bold">No duplicates found. Your catalog is clean.</p>
            </div>
          )}

          {!loading && !error && !done && groups.length > 0 && (
            <div className="space-y-5">
              <p className="text-xs font-bold text-gray-500">
                Found <span className="text-red-500 font-black">{groups.length}</span> duplicate group{groups.length === 1 ? '' : 's'} —
                {' '}<span className="text-red-500 font-black">{totalToDelete}</span> cop{totalToDelete === 1 ? 'y' : 'ies'} will be deleted.
                The green card in each row is the one being kept — tap any card to switch.
              </p>
              <div className="space-y-4">
                {groups.map((g, i) => (
                  <div key={i}>
                    <div className="flex items-center justify-between mb-1.5">
                      <p className="text-xs font-black text-gray-700 truncate">{g.name}</p>
                      <span className="shrink-0 text-[10px] font-black text-gray-400 uppercase tracking-widest">{g.category}</span>
                    </div>
                    <div className="flex gap-2 overflow-x-auto pb-1">
                      {g.products.map(p => (
                        <DedupeProductCard
                          key={p._id}
                          product={p}
                          isKeep={selections[i] === p._id}
                          onClick={() => setSelections(prev => ({ ...prev, [i]: p._id }))}
                        />
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        {!loading && !error && !done && groups.length > 0 && (
          <div className="flex items-center gap-2 px-5 py-4 border-t border-gray-100 shrink-0">
            <button
              onClick={onClose}
              className="flex-1 py-2.5 rounded-xl border-2 border-gray-200 text-gray-600 text-sm font-black uppercase tracking-widest hover:border-gray-300 transition">
              Cancel
            </button>
            <button
              onClick={handleConfirm}
              disabled={running}
              className="flex-1 py-2.5 rounded-xl bg-red-500 hover:bg-red-600 disabled:opacity-60 text-white text-sm font-black uppercase tracking-widest transition flex items-center justify-center gap-2">
              {running ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
              {running ? 'Deleting...' : `Delete ${totalToDelete}`}
            </button>
          </div>
        )}

        {(done || (!loading && (error || groups.length === 0))) && (
          <div className="px-5 py-4 border-t border-gray-100 shrink-0">
            <button
              onClick={onClose}
              className="w-full py-2.5 rounded-xl bg-gray-900 hover:bg-gray-800 text-white text-sm font-black uppercase tracking-widest transition">
              Close
            </button>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}

// ── Fill product pictures from a supplier's website ───────────────────────────────────────
// For products already in the system. Looks each product up on the supplier's site (item number first, then name),
// saves the supplier's picture in our own storage, and shows old vs new for you to tick before anything is changed.
// Purchase orders show the product's picture, so they pick these up automatically.
function SupplierImagesModal({ products, onClose, onApplied }: {
  products: Product[]; onClose: () => void;
  onApplied: (updates: { id: string; imageUrl: string }[]) => void;
}) {
  type Found = { imageUrl: string; matchedTitle: string };
  const [site, setSite] = useState('');
  const [recent, setRecent] = useState<string[]>([]);
  const [onlyMissing, setOnlyMissing] = useState(true);
  const [phase, setPhase] = useState<'setup' | 'running' | 'review' | 'saving' | 'done'>('setup');
  const [found, setFound] = useState<Record<string, Found>>({});
  const [notFound, setNotFound] = useState<string[]>([]);
  const [failedMsg, setFailedMsg] = useState('');
  const [lastProblem, setLastProblem] = useState('');
  const [check, setCheck] = useState<any>(null);
  const [checking, setChecking] = useState(false);
  const [pickFor, setPickFor] = useState<string | null>(null);
  const [pickQuery, setPickQuery] = useState('');
  const [pickResults, setPickResults] = useState<{ title: string; code: string; image: string; image2: string }[]>([]);
  const [pickBusy, setPickBusy] = useState(false);
  const [pickMsg, setPickMsg] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [saved, setSaved] = useState({ ok: 0, failed: 0 });
  const stopRef = useRef(false);

  useEffect(() => {
    try { const r = JSON.parse(localStorage.getItem('tags_invoice_suppliers') || '[]'); setRecent(r); if (r[0]) setSite(String(r[0]).replace(/^https?:\/\//, '')); } catch {}
  }, []);
  const normalizeSite = (v: string) => { const t = v.trim(); return !t ? '' : /^https?:\/\//i.test(t) ? t : `https://${t}`; };

  const list = products.filter(p => p.name?.trim() && (!onlyMissing || !getImg(p)));
  const foundList = list.filter(p => found[p._id]);

  const testConnection = async () => {
    const siteUrl = normalizeSite(site); if (!siteUrl) return;
    setChecking(true); setCheck(null);
    try {
      const res = await fetch('/api/products?supplierCheck=true', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ siteUrl, sampleName: (list[0] || products[0])?.name || '' }) });
      setCheck(await res.json().catch(() => ({ ok: false, error: 'The server sent an unexpected reply.' })));
    } catch { setCheck({ ok: false, error: 'Network problem — please try again.' }); }
    finally { setChecking(false); }
  };

  const guessCode = (n: string) => n.split(/[\s,;|()]+/).map(t => t.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '')).find(t => /\d/.test(t) && t.replace(/[^A-Za-z0-9]/g, '').length >= 3 && !/^\d+(pcs|pc|in1|d|cm|mm|ml|kg|g)$/i.test(t)) || '';
  const searchFor = async (q: string) => {
    const siteUrl = normalizeSite(site); if (!siteUrl || !q.trim()) return;
    setPickBusy(true); setPickMsg(''); setPickResults([]);
    try {
      const res = await fetch('/api/products?supplierSearch=true', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ siteUrl, q: q.trim() }) });
      const d = await res.json().catch(() => ({}));
      if (d.supported === false) setPickMsg("This supplier's website can't be searched here yet.");
      else if (d.error) setPickMsg(d.error);
      else if (!d.results?.length) setPickMsg('Nothing found. Try one word of the name, or the item number.');
      else setPickResults(d.results);
    } catch { setPickMsg('Network problem — please try again.'); }
    finally { setPickBusy(false); }
  };
  const openPick = (p: Product) => {
    if (pickFor === p._id) { setPickFor(null); return; }
    const q = guessCode(p.name) || p.name.split(/\s+/).filter(w => w.length >= 4)[0] || p.name;
    setPickFor(p._id); setPickQuery(q); searchFor(q);
  };
  const choosePicture = async (p: Product, c: { title: string; image: string }) => {
    setPickBusy(true); setPickMsg('');
    try {
      const res = await fetch('/api/products?imageFromLink=true', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: c.image, name: p.name }) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.imageUrl) throw new Error(d.error || 'Could not use that picture');
      setFound(f => ({ ...f, [p._id]: { imageUrl: d.imageUrl, matchedTitle: c.title } }));
      setNotFound(nf => nf.filter(id => id !== p._id));
      setPicked(pk => new Set([...pk, p._id]));
      setPickFor(null);
    } catch (e: any) { setPickMsg(e.message || 'Something went wrong'); }
    finally { setPickBusy(false); }
  };

  const run = async () => {
    const siteUrl = normalizeSite(site); if (!siteUrl) return;
    try { const next = [siteUrl, ...recent.filter(x => x !== siteUrl)].slice(0, 8); localStorage.setItem('tags_invoice_suppliers', JSON.stringify(next)); setRecent(next); } catch {}
    stopRef.current = false; setPhase('running'); setFailedMsg(''); setLastProblem('');
    const todo = list.filter(p => !found[p._id]);
    setProgress({ done: 0, total: todo.length });
    const acc: Record<string, Found> = { ...found }; const miss: string[] = []; let done = 0; let hardError = '';
    const queue = [...todo];
    const worker = async () => {
      let p: Product | undefined;
      while (!stopRef.current && (p = queue.shift())) {
        const it = p;
        try {
          const res = await fetch('/api/products?supplierImage=true', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: it.name, siteUrl, itemCode: (it as any).sku || '' }) });
          const d = await res.json().catch(() => ({}));
          if (d.found && d.imageUrl) acc[it._id] = { imageUrl: d.imageUrl, matchedTitle: d.matchedTitle || '' };
          else { miss.push(it._id); if (d.error) { if (!hardError) hardError = d.error; setLastProblem(d.error); } }
        } catch { miss.push(it._id); setLastProblem('The server did not answer — check your connection'); }
        done++; setProgress({ done, total: todo.length }); setFound({ ...acc });
      }
    };
    await Promise.all(Array.from({ length: 3 }, worker));
    setNotFound(miss); setFound({ ...acc }); if (hardError && Object.keys(acc).length === 0) setFailedMsg(hardError);
    setPicked(new Set(list.filter(p => acc[p._id]).map(p => p._id)));
    setPhase('review');
  };

  const save = async () => {
    setPhase('saving');
    const updates = foundList.filter(p => picked.has(p._id)).map(p => ({ id: p._id, imageUrl: found[p._id].imageUrl }));
    let ok = 0, failed = 0; const applied: { id: string; imageUrl: string }[] = [];
    for (let i = 0; i < updates.length; i += 80) {
      const chunk = updates.slice(i, i + 80);
      try {
        const res = await fetch('/api/products?applyImages=true', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ updates: chunk }) });
        const d = await res.json().catch(() => ({}));
        if (!res.ok || !d.success) throw new Error(d.error || 'failed');
        ok += chunk.length; applied.push(...chunk);
      } catch { failed += chunk.length; }
    }
    onApplied(applied);
    setSaved({ ok, failed }); setPhase('done');
  };

  const busy = phase === 'running' || phase === 'saving';
  const toggle = (id: string) => setPicked(prev => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  return (
    <div className="fixed inset-0 z-[100] bg-black/60 flex items-center justify-center p-4" onClick={() => !busy && onClose()}>
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-3xl max-h-[92vh] flex flex-col" onClick={e => e.stopPropagation()}>
        <div className="p-4 border-b border-gray-100 flex items-start justify-between gap-3">
          <div>
            <p className="text-sm font-black uppercase tracking-widest text-gray-800 flex items-center gap-2"><ImageIcon className="w-4 h-4 text-[#FA5600]" /> Fill pictures from supplier website</p>
            <p className="text-[11px] text-gray-400 mt-0.5">Finds each product on the supplier's site and shows old vs new. Nothing changes until you tick and save. Purchase orders show product pictures, so they update too.</p>
          </div>
          <button onClick={onClose} disabled={busy} className="text-gray-400 hover:text-gray-700 text-lg leading-none disabled:opacity-40">✕</button>
        </div>

        <div className="p-4 overflow-y-auto flex-1 space-y-3">
          {phase === 'setup' && (
            <>
              <label className="block">
                <span className="text-[10px] font-black uppercase tracking-widest text-gray-500">Supplier website</span>
                <input value={site} onChange={e => setSite(e.target.value)} list="pm-suppliers" placeholder="e.g. toyszone.co.in"
                  className="mt-1 w-full text-sm border-2 border-gray-200 rounded-xl px-3 py-2.5 focus:outline-none focus:border-[#FA5600]" />
                <datalist id="pm-suppliers">{recent.map(r => <option key={r} value={String(r).replace(/^https?:\/\//, '')} />)}</datalist>
              </label>
              <div className="bg-orange-50 border border-orange-200 rounded-xl p-3 text-xs text-gray-700">
                <p className="font-black">{list.length} product{list.length === 1 ? '' : 's'} will be looked up</p>
                {products.length === 0 && <p className="mt-1 text-red-600 font-bold">The product list is still loading. Wait until the products appear on the page, then close this and open it again.</p>}
                <p className="mt-1 text-gray-500">This is the list currently shown on the page. To do just one category or supplier's items, set the filter first and open this again.</p>
              </div>
              <div className="space-y-2">
                <button onClick={testConnection} disabled={checking || !site.trim()}
                  className="text-[11px] font-black uppercase tracking-widest px-3 py-2 rounded-lg bg-gray-900 text-white hover:bg-gray-700 disabled:opacity-50">{checking ? 'Testing…' : 'Test connection to this supplier'}</button>
                {check && (
                  <div className={`text-xs rounded-xl p-3 border ${(check.ok && check.image?.ok) || check.verdict === 'ok' ? 'bg-green-50 border-green-200 text-green-800' : check.verdict === 'javascript' || check.verdict === 'unknown' ? 'bg-amber-50 border-amber-200 text-amber-800' : 'bg-red-50 border-red-200 text-red-700'}`}>
                    {check.supported === false && check.generic && (
                      <div className="space-y-1 font-bold">
                        {check.verdict === 'ok' && <p>✔ This website can be searched automatically{check.sample?.found ? ` — trial lookup of “${check.sample.name}” found “${check.sample.title}”` : ` (${check.platform} store, ${check.listed} products readable)`}. You can run the lookup.</p>}
                        {check.verdict === 'javascript' && <><p>This website builds its product list with JavaScript (like Toys Zone did), so it can't be read automatically yet.</p><p className="font-normal">To connect it: open the site in Chrome → press F12 → Network → Fetch/XHR → reload → find the request that returns the products → right-click it → Copy → Copy response, and send me one product from it. Adding it afterwards is a small change.</p></>}
                        {check.verdict === 'blocked' && <p>The website refused our server ({check.error}). It blocks automated visitors, so it can't be read automatically.</p>}
                        {check.verdict === 'unreachable' && <p>Could not open the website: {check.error}. Check the address.</p>}
                        {check.verdict === 'invalid' && <p>{check.note}</p>}
                        {check.verdict === 'unknown' && <><p>The page opened ({check.platform} site) but no product list could be found{check.sample && !check.sample.found ? `, and a trial lookup of “${check.sample.name}” found nothing` : ''}.</p><p className="font-normal">Send me the website address and one product-page link and I'll check how to read it.</p></>}
                      </div>
                    )}
                    {check.supported === false && !check.generic && <p className="font-bold">This website isn't connected yet.</p>}
                    {check.supported !== false && !check.ok && <p className="font-bold">Could not read the supplier's product list: {check.error}</p>}
                    {check.ok && (
                      <>
                        <p className="font-black">✔ Product list readable: {check.total} products ({check.withPictures} with pictures · {check.withRealNames} with real names · {check.withPictures - check.withRealNames} code only)</p>
                        <p className="mt-1 font-bold">{check.image?.ok ? '✔ Pictures load correctly' : `✘ Pictures could not be downloaded (${(check.image?.tried || []).map((t: any) => `${t.status}`).join(', ') || 'no picture address'}) — nothing can be saved until this is fixed`}</p>
                        <p className="mt-1 text-[11px] opacity-80">Examples: {(check.sample || []).map((x: any) => x.name === x.code ? x.code : `${x.code} — ${x.name}`).join(' · ')}</p>
                      </>
                    )}
                  </div>
                )}
              </div>
              <label className="flex items-start gap-2 text-xs text-gray-700 cursor-pointer"><input type="checkbox" checked={onlyMissing} onChange={e => setOnlyMissing(e.target.checked)} className="mt-0.5 accent-[#FA5600]" /><span>Only products that have <b>no picture</b> yet <span className="text-gray-400">(untick to also look for a replacement for products that already have one — the old picture stays in the gallery)</span></span></label>
              <p className="text-[11px] text-gray-400">Roughly {Math.max(1, Math.ceil(list.length * 4 / 3 / 60))} minute{Math.ceil(list.length * 4 / 3 / 60) <= 1 ? '' : 's'}. You can stop at any time and keep what was found.</p>
            </>
          )}

          {phase === 'running' && (
            <div className="py-6 text-center">
              <Loader2 className="w-7 h-7 text-[#FA5600] mx-auto mb-3 animate-spin" />
              <p className="text-sm font-black text-gray-700">Looking up pictures… {progress.done} / {progress.total}</p>
              <p className="text-xs text-gray-400 mt-1 font-bold">{Object.keys(found).length} found so far</p>
              {lastProblem && <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2 mt-3 font-bold">Problem: {lastProblem}</p>}
              {!lastProblem && progress.done >= 15 && Object.keys(found).length === 0 && <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mt-3 font-bold">Nothing matched in the first {progress.done} products. You can stop and use “Test connection” to check the supplier's data.</p>}
              <div className="w-full bg-gray-100 rounded-full h-2.5 mt-3"><div className="bg-[#FA5600] h-2.5 rounded-full transition-all" style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%` }} /></div>
            </div>
          )}

          {phase === 'review' && (
            <>
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <p className="text-xs font-black text-gray-600">{foundList.length} found · {picked.size} selected · {notFound.length} not found</p>
                <div className="flex gap-2">
                  <button onClick={() => setPicked(new Set(foundList.map(p => p._id)))} className="text-[10px] font-black uppercase px-2.5 py-1.5 rounded-lg bg-gray-100 text-gray-600 hover:bg-gray-200">Select all</button>
                  <button onClick={() => setPicked(new Set())} className="text-[10px] font-black uppercase px-2.5 py-1.5 rounded-lg bg-gray-100 text-gray-600 hover:bg-gray-200">Select none</button>
                </div>
              </div>
              {failedMsg && <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-xl p-3 font-bold">{failedMsg}</p>}
              {foundList.map(p => (
                <label key={p._id} className={`border rounded-xl p-2.5 flex items-center gap-3 cursor-pointer ${picked.has(p._id) ? 'border-[#FA5600]/40 bg-orange-50/30' : 'border-gray-200 opacity-60'}`}>
                  <input type="checkbox" checked={picked.has(p._id)} onChange={() => toggle(p._id)} className="w-4 h-4 accent-[#FA5600] shrink-0" />
                  <div className="w-14 h-14 rounded-lg border border-gray-200 bg-gray-50 overflow-hidden shrink-0 flex items-center justify-center">
                    {getImg(p) ? <img src={getImg(p) || undefined} alt="" className="w-full h-full object-cover" /> : <span className="text-[9px] text-gray-300 font-bold">No picture</span>}
                  </div>
                  <span className="text-gray-300 font-black">→</span>
                  <img src={found[p._id].imageUrl} alt="" className="w-14 h-14 rounded-lg object-cover border border-green-300 shrink-0" />
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-black text-gray-800 truncate">{p.name}</p>
                    <p className="text-[10px] text-gray-400 font-bold truncate">Supplier's listing: {found[p._id].matchedTitle || '—'}</p>
                  </div>
                </label>
              ))}
              {foundList.length === 0 && <p className="text-xs text-gray-400 text-center py-8">No pictures were found{failedMsg ? '' : ' on that website for these products'}. Check the website address, or try another supplier.</p>}
              {notFound.length > 0 && (
                <div className="space-y-1.5">
                  <p className="font-black text-gray-500 uppercase tracking-widest text-[10px]">Not found automatically ({notFound.length}) — tap one to choose its picture yourself</p>
                  <div className="max-h-72 overflow-y-auto space-y-1.5">
                    {notFound.map(id => {
                      const p = products.find(x => x._id === id); if (!p) return null;
                      return (
                        <div key={id} className="border border-gray-200 rounded-xl">
                          <button onClick={() => openPick(p)} className="w-full text-left px-3 py-2 flex items-center justify-between gap-2 hover:bg-gray-50 rounded-xl">
                            <span className="text-xs font-bold text-gray-700 truncate">{p.name}</span>
                            <span className="text-[10px] font-black uppercase tracking-widest text-[#FA5600] shrink-0">{pickFor === id ? 'Close' : 'Choose picture'}</span>
                          </button>
                          {pickFor === id && (
                            <div className="px-3 pb-3 space-y-2">
                              <div className="flex gap-2">
                                <input value={pickQuery} onChange={e => setPickQuery(e.target.value)} onKeyDown={e => e.key === 'Enter' && searchFor(pickQuery)} placeholder="Item number or a word of the name"
                                  className="flex-1 text-xs border border-gray-200 rounded-lg px-3 py-2 focus:outline-none focus:border-[#FA5600]" />
                                <button onClick={() => searchFor(pickQuery)} disabled={pickBusy} className="px-3 py-2 bg-gray-900 text-white text-[11px] font-black uppercase rounded-lg disabled:opacity-50">{pickBusy ? '…' : 'Search'}</button>
                              </div>
                              {pickMsg && <p className="text-[11px] text-gray-500 font-bold">{pickMsg}</p>}
                              {pickResults.length > 0 && (
                                <div className="grid grid-cols-4 sm:grid-cols-6 gap-2 max-h-52 overflow-y-auto">
                                  {pickResults.map((c, i) => (
                                    <button key={i} onClick={() => choosePicture(p, c)} disabled={pickBusy} title={`${c.title}${c.code && c.code !== c.title ? ` (${c.code})` : ''}`}
                                      className="border border-gray-200 hover:border-[#FA5600] rounded-lg overflow-hidden bg-white text-left disabled:opacity-50">
                                      <img src={c.image} alt="" loading="lazy" className="w-full aspect-square object-cover bg-gray-100"
                                        onError={e => { const im = e.currentTarget; if (c.image2 && im.src !== c.image2) im.src = c.image2; else im.style.opacity = '0.2'; }} />
                                      <p className="text-[9px] font-black text-gray-700 px-1 py-0.5 truncate">{c.title}</p>
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          )}

          {phase === 'saving' && (
            <div className="py-6 text-center">
              <Loader2 className="w-7 h-7 text-[#FA5600] mx-auto mb-3 animate-spin" />
              <p className="text-sm font-black text-gray-700">Saving pictures…</p>
              <p className="text-xs text-gray-400 mt-1 font-bold">Please don't close this window</p>
            </div>
          )}

          {phase === 'done' && (
            <div className="py-8 text-center">
              <Check className="w-9 h-9 text-green-600 mx-auto mb-2" />
              <p className="text-sm font-black text-gray-800">{saved.ok} product picture{saved.ok === 1 ? '' : 's'} updated</p>
              {saved.failed > 0 && <p className="text-xs text-red-500 mt-1">{saved.failed} could not be saved — run it again for those.</p>}
            </div>
          )}
        </div>

        <div className="p-4 border-t border-gray-100 flex gap-2 justify-end">
          {phase === 'setup' && <button onClick={run} disabled={list.length === 0 || !site.trim()}
            className="px-5 py-2.5 bg-[#FA5600] text-white font-black uppercase tracking-widest text-xs rounded-xl hover:bg-[#E04A00] transition disabled:opacity-50">Look up {list.length} products</button>}
          {phase === 'running' && <button onClick={() => { stopRef.current = true; }}
            className="px-5 py-2.5 border-2 border-gray-200 text-gray-600 font-black uppercase tracking-widest text-xs rounded-xl hover:border-red-400 hover:text-red-500 transition">Stop and review what was found</button>}
          {phase === 'review' && <>
            <button onClick={onClose} className="px-4 py-2.5 border-2 border-gray-200 text-gray-600 font-black uppercase tracking-widest text-xs rounded-xl">Discard</button>
            <button onClick={save} disabled={picked.size === 0}
              className="px-5 py-2.5 bg-[#FA5600] text-white font-black uppercase tracking-widest text-xs rounded-xl hover:bg-[#E04A00] transition disabled:opacity-50">Save {picked.size} picture{picked.size === 1 ? '' : 's'}</button>
          </>}
          {phase === 'done' && <button onClick={onClose} className="px-5 py-2.5 bg-[#FA5600] text-white font-black uppercase tracking-widest text-xs rounded-xl">Close</button>}
        </div>
      </div>
    </div>
  );
}

// ── Mass tidy-up of categories + age groups (AI) ──────────────────────────────────────────
// Checks the products currently shown (respects search + filters). The AI may only choose from YOUR category list; when nothing
// fits it proposes a NEW category, which is created only if you approve it. Nothing is saved until you review and press Save.
function AiOrganizeModal({ products, categories, onClose, onApplied }: {
  products: Product[]; categories: any[]; onClose: () => void;
  onApplied: (updates: { id: string; category?: string; subcategory?: string; ageGroups?: string[]; name?: string; keywords?: string[] }[], categoriesChanged: boolean, reviewed?: { groups: { ids: string[]; tasks: { category: boolean; age: boolean; name: boolean; keywords: boolean } }[] }) => void;
}) {
  type NewCat = { category: string; subcategory: string; categoryIsNew: boolean };
  type Row = { category?: string; subcategory?: string; newCategory?: NewCat | null; ageGroups?: string[]; suggestedName?: string; nameSource?: string; keywords?: string[] };
  const [doCategory, setDoCategory] = useState(true);
  const [doAge, setDoAge] = useState(true);
  const [doKeywords, setDoKeywords] = useState(false);   // AI search words: Hindi/Hinglish names, synonyms, themes
  const [doName, setDoName] = useState(false);   // AI reads the picture + packaging and suggests a clearer product name
  const [onlyTodo, setOnlyTodo] = useState(false);
  const [skipChecked, setSkipChecked] = useState(true);   // skip products this tool already reviewed on an earlier run
  const [phase, setPhase] = useState<'setup' | 'running' | 'review' | 'saving' | 'done'>('setup');
  const [results, setResults] = useState<Record<string, Row>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [approvedNew, setApprovedNew] = useState<Record<string, boolean>>({});
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [saveInfo, setSaveInfo] = useState({ ok: 0, failed: 0, created: [] as string[], checked: 0, reviewed: 0 });
  const stopRef = useRef(false);
  const ranRef = useRef<Record<string, { category: boolean; age: boolean; name: boolean; keywords: boolean }>>({});   // which checks were actually run on each product

  const mains = categories.filter((c: any) => !c.parentId);
  const subsOf = (name: string) => { const m = mains.find((c: any) => c.name === name); return m ? categories.filter((c: any) => c.parentId === String(m._id)) : []; };

  // Each product only gets the checks it has NOT had yet. A product noted for categories + age groups but never for names is
  // skipped for the first two and only checked for the name (so ticking a new option never restarts the whole catalogue).
  const taskDone = (p: Product, t: 'category' | 'age' | 'name' | 'keywords') => !!p.aiOrganizedAt && !!p.aiOrganizedTasks?.[t];
  const missingFor = (p: Product) => ({
    category: doCategory && !(skipChecked && taskDone(p, 'category')),
    age: doAge && !(skipChecked && taskDone(p, 'age')),
    name: doName && !!getImg(p) && !(skipChecked && taskDone(p, 'name')),   // a name can only be read from a picture
    keywords: doKeywords && !(skipChecked && taskDone(p, 'keywords')),
  });
  const needsCheck = (p: Product) => { const m = missingFor(p); return m.category || m.age || m.name || m.keywords; };
  const baseList = products.filter(p => p.name?.trim() && (!(doName && !doCategory && !doAge && !doKeywords) || !!getImg(p)) && (!onlyTodo || (doAge && !(p.ageGroups?.length)) || (doCategory && !(p.category || '').trim())));
  const list = skipChecked ? baseList.filter(needsCheck) : baseList;
  const checkedEarlier = baseList.length - baseList.filter(needsCheck).length;                     // fully done for everything ticked
  const partialCount = list.filter(p => (doCategory && taskDone(p, 'category')) || (doAge && taskDone(p, 'age')) || (doName && taskDone(p, 'name'))).length;
  const notedCat = baseList.filter(p => taskDone(p, 'category')).length, notedAge = baseList.filter(p => taskDone(p, 'age')).length, notedName = baseList.filter(p => taskDone(p, 'name')).length;
  const newKey = (n: NewCat) => `${n.category}||${n.subcategory}`;

  // What would change for a product, given what the AI answered (an empty/unsure AI answer never wipes existing data)
  const changesFor = (p: Product) => {
    const r = results[p._id];
    if (!r) return null;
    const catChange = doCategory && !r.newCategory && !!r.category && (r.category !== (p.category || '') || (!!r.subcategory && r.subcategory !== (p.subcategory || '')));
    const newCat = doCategory && r.newCategory ? r.newCategory : null;
    const ageChange = doAge && !!r.ageGroups && r.ageGroups.length > 0 && !sameAges(r.ageGroups, p.ageGroups);
    const nameChange = doName && !!r.suggestedName?.trim() && r.suggestedName.trim().toLowerCase() !== (p.name || '').trim().toLowerCase();
    const kwChange = doKeywords && !!r.keywords?.length && [...r.keywords].sort().join('|') !== [...(p.searchKeywords || [])].sort().join('|');
    return { catChange, newCat, ageChange, nameChange, kwChange };
  };
  const reviewList = list.filter(p => { const c = changesFor(p); return c && (c.catChange || c.newCat || c.ageChange || c.nameChange || c.kwChange); });
  const checkedOk = list.filter(p => results[p._id] && !reviewList.includes(p)).length;
  const notChecked = list.filter(p => results[p._id] === undefined).length;
  const newPairs = Array.from(new Map(reviewList.map(p => changesFor(p)!.newCat).filter((n): n is NewCat => !!n).map(n => [newKey(n), n])).values());
  const effectiveAgeNote = doAge ? ' and age group' : '';

  const run = async () => {
    stopRef.current = false; setPhase('running');
    const todo = list.filter(p => results[p._id] === undefined);
    // Products that still need the same checks are batched together
    const groups = new Map<string, { tasks: { category: boolean; age: boolean; name: boolean; keywords: boolean }; items: Product[] }>();
    todo.forEach(p => { const t = missingFor(p); const key = `${+t.category}${+t.age}${+t.name}${+t.keywords}`; if (!groups.has(key)) groups.set(key, { tasks: t, items: [] }); groups.get(key)!.items.push(p); });
    setProgress({ done: 0, total: todo.length });
    const acc = { ...results }; const errs: Record<string, string> = {}; let done = 0;
    for (const g of Array.from(groups.values())) {
      for (let i = 0; i < g.items.length; i += 8) {
        if (stopRef.current) break;
        const chunk = g.items.slice(i, i + 8);
        try {
          const res = await fetch('/api/products?classifyProducts=true', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ items: chunk.map(p => ({ id: p._id, name: p.name, category: p.category || '', subcategory: p.subcategory || '', imageUrl: getImg(p) || '' })), tasks: g.tasks }),
          });
          const text = await res.text();
          let data: any; try { data = JSON.parse(text); } catch { throw new Error('The server took too long or sent an error. Please try again.'); }
          if (!res.ok || !data.success) throw new Error(data.error || `Server error (${res.status})`);
          chunk.forEach(p => { const d = data.results?.[p._id]; if (d) { acc[p._id] = d; ranRef.current[p._id] = g.tasks; } else errs[p._id] = 'The AI returned nothing for this product'; });
        } catch (e: any) {
          const msg = e?.message || 'Network error';
          chunk.forEach(p => { errs[p._id] = msg; });
          if (/limit|quota/i.test(msg)) stopRef.current = true; // free AI limit hit — stop instead of failing every batch
        }
        done += chunk.length;
        setResults({ ...acc }); setErrors({ ...errs });
        setProgress({ done: Math.min(done, todo.length), total: todo.length });
        if (done < todo.length && !stopRef.current) await new Promise(r => setTimeout(r, 3000));
      }
      if (stopRef.current) break;
    }
    // pre-tick everything that would change
    const ids = new Set<string>();
    list.forEach(p => {
      const r = acc[p._id]; if (!r) return;
      const catChange = doCategory && !r.newCategory && !!r.category && (r.category !== (p.category || '') || (!!r.subcategory && r.subcategory !== (p.subcategory || '')));
      const ageChange = doAge && !!r.ageGroups && r.ageGroups.length > 0 && !sameAges(r.ageGroups, p.ageGroups);
      const nameChange = doName && !!r.suggestedName?.trim() && r.suggestedName.trim().toLowerCase() !== (p.name || '').trim().toLowerCase();
      const kwChange = doKeywords && !!r.keywords?.length && [...r.keywords].sort().join('|') !== [...(p.searchKeywords || [])].sort().join('|');
      if (catChange || (doCategory && r.newCategory) || ageChange || nameChange || kwChange) ids.add(p._id);
    });
    setPicked(ids);
    setPhase('review');
  };

  const save = async () => {
    setPhase('saving');
    const updates: any[] = [];
    reviewList.filter(p => picked.has(p._id)).forEach(p => {
      const c = changesFor(p)!; const r = results[p._id];
      const u: any = { id: p._id };
      if (c.catChange) { u.category = r.category; u.subcategory = r.subcategory || ''; }
      else if (c.newCat && approvedNew[newKey(c.newCat)]) { u.category = c.newCat.category; u.subcategory = c.newCat.subcategory; u.ensure = true; }
      if (c.ageChange) u.ageGroups = r.ageGroups;
      if (c.nameChange) { u.name = r.suggestedName!.trim(); u.oldName = p.name; }
      if (c.kwChange) u.keywords = r.keywords;
      if (u.category !== undefined || u.ageGroups !== undefined || u.name !== undefined || u.keywords !== undefined) updates.push(u);
    });
    let ok = 0, failed = 0; const created: string[] = []; const failedIds = new Set<string>();
    for (let i = 0; i < updates.length; i += 80) {
      const chunk = updates.slice(i, i + 80);
      try {
        const res = await fetch('/api/products?applyClassification=true', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ updates: chunk }) });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) throw new Error(data.error || 'failed');
        ok += chunk.length; (data.created || []).forEach((c: string) => { if (!created.includes(c)) created.push(c); });
      } catch { failed += chunk.length; chunk.forEach(u => failedIds.add(u.id)); }
      setSaveInfo({ ok, failed, created, checked: 0, reviewed: 0 });
    }
    // Put a "checked by AI" note on every reviewed product (changed, left as it is, or already correct), for exactly the checks that were run on it
    const byKey = new Map<string, { ids: string[]; tasks: { category: boolean; age: boolean; name: boolean; keywords: boolean } }>();
    list.filter(p => results[p._id] && !failedIds.has(p._id)).forEach(p => {
      const t = ranRef.current[p._id] || { category: doCategory, age: doAge, name: doName, keywords: doKeywords };
      const key = `${+t.category}${+t.age}${+t.name}${+t.keywords}`;
      if (!byKey.has(key)) byKey.set(key, { ids: [], tasks: t });
      byKey.get(key)!.ids.push(p._id);
    });
    let checked = 0, reviewedTotal = 0; const notedGroups: { ids: string[]; tasks: { category: boolean; age: boolean; name: boolean; keywords: boolean } }[] = [];
    for (const g of Array.from(byKey.values())) {
      reviewedTotal += g.ids.length;
      const okIds: string[] = [];
      for (let i = 0; i < g.ids.length; i += 400) {
        const chunk = g.ids.slice(i, i + 400);
        try {
          const res = await fetch('/api/products?applyClassification=true', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ updates: [], reviewedIds: chunk, tasks: g.tasks }) });
          const data = await res.json().catch(() => ({}));
          if (res.ok && data.success) { checked += chunk.length; okIds.push(...chunk); }
        } catch { /* the changes themselves are saved; only the note is missing */ }
      }
      if (okIds.length) notedGroups.push({ ids: okIds, tasks: g.tasks });
    }
    onApplied(updates.map(u => ({ id: u.id, category: u.category, subcategory: u.subcategory, ageGroups: u.ageGroups, name: u.name, keywords: u.keywords })), created.length > 0, { groups: notedGroups });
    setSaveInfo({ ok, failed, created, checked, reviewed: reviewedTotal });
    setPhase('done');
  };

  const busy = phase === 'running' || phase === 'saving';
  const toggle = (id: string) => setPicked(prev => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const setRow = (id: string, patch: Partial<Row>) => setResults(r => ({ ...r, [id]: { ...r[id], ...patch } }));
  const batches = Math.ceil(list.length / 8);

  return (
    <div className="fixed inset-0 z-[100] bg-black/60 flex items-center justify-center p-4" onClick={() => !busy && onClose()}>
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-3xl max-h-[92vh] flex flex-col" onClick={e => e.stopPropagation()}>
        <div className="p-4 border-b border-gray-100 flex items-start justify-between gap-3">
          <div>
            <p className="text-sm font-black uppercase tracking-widest text-gray-800 flex items-center gap-2"><Tag className="w-4 h-4 text-[#FA5600]" /> Organise with AI — categories &amp; age groups</p>
            <p className="text-[11px] text-gray-400 mt-0.5">AI looks at each product's name and picture and chooses from YOUR category list. Nothing is saved until you review and press Save.</p>
          </div>
          <button onClick={onClose} disabled={busy} className="text-gray-400 hover:text-gray-700 text-lg leading-none disabled:opacity-40">✕</button>
        </div>

        <div className="p-4 overflow-y-auto flex-1 space-y-3">
          {phase === 'setup' && (
            <>
              <div className="bg-orange-50 border border-orange-200 rounded-xl p-3 text-xs text-gray-700">
                <p className="font-black">{list.length} product{list.length === 1 ? '' : 's'} will be checked{skipChecked && checkedEarlier > 0 ? ` · ${checkedEarlier} fully checked earlier (skipped)` : ''}{skipChecked && partialCount > 0 ? ` · ${partialCount} only need the check(s) they are missing` : ''}</p>
                <p className="mt-1 text-[11px] text-gray-500 font-bold">Notes from earlier runs — categories: {notedCat} · age groups: {notedAge} · names: {notedName} (of {baseList.length} products){notedCat + notedAge + notedName === 0 ? '. None yet: a note is saved only when you press the Save button at the end of a run. Closing or Discard saves nothing.' : ''}</p>
                {products.length === 0 && <p className="mt-1 text-red-600 font-bold">The product list is still loading. Wait until the products appear on the page, then close this and open it again.</p>}
                <p className="mt-1 text-gray-500">This is the list currently shown on the page. To check only one category or search result, close this, set the filter, and open this again. To check everything, reset all filters first.</p>
              </div>
              <div className="space-y-2">
                <label className="flex items-start gap-2 text-xs text-gray-700 cursor-pointer"><input type="checkbox" checked={doCategory} onChange={e => setDoCategory(e.target.checked)} className="mt-0.5 accent-[#FA5600]" /><span><b>Fix categories &amp; sub-categories</b> — move products that are in the wrong place; suggest a new category when none of yours fits</span></label>
                <label className="flex items-start gap-2 text-xs text-gray-700 cursor-pointer"><input type="checkbox" checked={doAge} onChange={e => setDoAge(e.target.checked)} className="mt-0.5 accent-[#FA5600]" /><span><b>Assign age groups</b> — 0–2, 3–5, 6–8, 9–12, 13+ (used by the customers' age filter)</span></label>
                <label className="flex items-start gap-2 text-xs text-gray-700 cursor-pointer"><input type="checkbox" checked={doName} onChange={e => setDoName(e.target.checked)} className="mt-0.5 accent-[#FA5600]" /><span><b>Suggest a clearer name from the picture &amp; packaging</b> — AI reads the text printed on the box and suggests the name the pack uses, so customers' searches find it. Only products with a picture. The old supplier name is kept as a hidden search word.</span></label>
                <label className="flex items-start gap-2 text-xs text-gray-700 cursor-pointer"><input type="checkbox" checked={doKeywords} onChange={e => setDoKeywords(e.target.checked)} className="mt-0.5 accent-[#FA5600]" /><span><b>Add search keywords</b> — AI writes the words customers may type for each product: synonyms, Hindi/Hinglish words (gaadi, pichkari, gudiya…), themes. Makes the shop search find products by any related word.</span></label>
                <label className="flex items-start gap-2 text-xs text-gray-700 cursor-pointer"><input type="checkbox" checked={skipChecked} onChange={e => setSkipChecked(e.target.checked)} className="mt-0.5 accent-[#FA5600]" /><span><b>Skip products already checked on an earlier run</b> — each product you save here gets a note, so every run carries on with the next unchecked ones{checkedEarlier > 0 ? ` (${checkedEarlier} in this list)` : ''}</span></label>
                <label className="flex items-start gap-2 text-xs text-gray-600 cursor-pointer"><input type="checkbox" checked={onlyTodo} onChange={e => setOnlyTodo(e.target.checked)} className="mt-0.5 accent-[#FA5600]" /><span>Only products that have no age group yet{doCategory ? ' or no category' : ''}</span></label>
              </div>
              <p className="text-[11px] text-gray-400">About {batches} AI request{batches === 1 ? '' : 's'} (8 products each) · roughly {Math.max(1, Math.ceil(batches * 8 / 60))} minute{Math.ceil(batches * 8 / 60) <= 1 ? '' : 's'}. If Google's free AI limit is reached it stops by itself and you can continue later — products already checked are kept.</p>
            </>
          )}

          {phase === 'running' && (
            <div className="py-6 text-center">
              <Loader2 className="w-7 h-7 text-[#FA5600] mx-auto mb-3 animate-spin" />
              <p className="text-sm font-black text-gray-700">Checking products… {progress.done} / {progress.total}</p>
              <div className="w-full bg-gray-100 rounded-full h-2.5 mt-3"><div className="bg-[#FA5600] h-2.5 rounded-full transition-all" style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%` }} /></div>
            </div>
          )}

          {phase === 'review' && (
            <>
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <p className="text-xs font-black text-gray-600">{reviewList.length} to change · {picked.size} selected · {checkedOk} already correct{notChecked > 0 ? ` · ${notChecked} not checked` : ''}</p>
                <div className="flex gap-2">
                  <button onClick={() => setPicked(new Set(reviewList.map(p => p._id)))} className="text-[10px] font-black uppercase px-2.5 py-1.5 rounded-lg bg-gray-100 text-gray-600 hover:bg-gray-200">Select all</button>
                  <button onClick={() => setPicked(new Set())} className="text-[10px] font-black uppercase px-2.5 py-1.5 rounded-lg bg-gray-100 text-gray-600 hover:bg-gray-200">Select none</button>
                </div>
              </div>

              {notChecked > 0 && (
                <div className="bg-red-50 border border-red-200 rounded-xl p-3 text-xs text-red-600">
                  {notChecked} product{notChecked === 1 ? '' : 's'} could not be checked{Object.values(errors)[0] ? ` — ${String(Object.values(errors)[0]).slice(0, 200)}` : ''}.
                  <button onClick={run} className="ml-2 font-black underline">Check the missing ones</button>
                </div>
              )}

              {newPairs.length > 0 && (
                <div className="bg-amber-50 border-2 border-amber-300 rounded-xl p-3 space-y-2">
                  <p className="text-xs font-black text-amber-800">⚠ Not in your category list — the AI suggests creating:</p>
                  {newPairs.map(n => {
                    const count = reviewList.filter(p => { const c = changesFor(p)!; return c.newCat && newKey(c.newCat) === newKey(n); }).length;
                    return (
                      <label key={newKey(n)} className="flex items-start gap-2 text-xs text-gray-700 cursor-pointer">
                        <input type="checkbox" checked={!!approvedNew[newKey(n)]} onChange={e => setApprovedNew(a => ({ ...a, [newKey(n)]: e.target.checked }))} className="mt-0.5 accent-[#FA5600]" />
                        <span><b>{n.categoryIsNew ? 'New category' : 'New sub-category'}: {n.category}{n.subcategory ? ` › ${n.subcategory}` : ''}</b> <span className="text-gray-400">· for {count} product{count === 1 ? '' : 's'} — tick to create it and move them there</span></span>
                      </label>
                    );
                  })}
                  <p className="text-[10px] text-amber-700">Left unticked, nothing is created and those products keep their current category{doAge ? ' (their age group can still be saved)' : ''}.</p>
                </div>
              )}

              {reviewList.map(p => {
                const c = changesFor(p)!; const r = results[p._id];
                const subOptions = subsOf(r.category || p.category || '');
                return (
                  <div key={p._id} className={`border rounded-xl p-3 flex gap-3 ${picked.has(p._id) ? 'border-[#FA5600]/40 bg-orange-50/30' : 'border-gray-200'}`}>
                    <input type="checkbox" checked={picked.has(p._id)} onChange={() => toggle(p._id)} className="mt-1 w-4 h-4 accent-[#FA5600] shrink-0" />
                    {getImg(p) && <img src={getImg(p) || undefined} alt="" className="w-14 h-14 rounded-lg object-cover border border-gray-100 shrink-0" />}
                    <div className="flex-1 min-w-0 space-y-1.5">
                      <p className="text-xs font-black text-gray-800 truncate">{p.name}</p>
                      {doKeywords && c.kwChange && (
                        <div className="text-[11px]">
                          <p className="text-gray-400"><span className="font-black uppercase">Search words now:</span> {(p.searchKeywords || []).join(', ') || '— none —'}</p>
                          <input value={(r.keywords || []).join(', ')} onChange={e => setRow(p._id, { keywords: e.target.value.split(',').map(x => x.trim()).filter(Boolean) })}
                            className="w-full mt-0.5 border-2 border-gray-200 rounded-lg px-2 py-1 text-xs font-bold text-gray-800 focus:border-[#FA5600] outline-none" />
                          <p className="text-[10px] text-gray-400 mt-0.5">Separated by commas — edit or delete any that don't fit</p>
                        </div>
                      )}
                      {doName && c.nameChange && (
                        <div className="text-[11px]">
                          <p className="text-gray-400"><span className="font-black uppercase">Name now:</span> {p.name}</p>
                          <div className="flex items-center gap-1.5 mt-0.5">
                            <span className="text-gray-400 font-black">→</span>
                            <input value={r.suggestedName || ''} onChange={e => setRow(p._id, { suggestedName: e.target.value })}
                              className="flex-1 border-2 border-gray-200 rounded-lg px-2 py-1 text-xs font-black text-gray-800 focus:border-[#FA5600] outline-none" />
                          </div>
                          <p className="text-[10px] text-gray-400 mt-0.5">{r.nameSource === 'packaging' ? '📦 Read from the packaging' : r.nameSource === 'picture' ? '🖼 Named from the picture (no readable text on the pack)' : ''} — edit it if needed</p>
                        </div>
                      )}
                      {doCategory && (c.catChange || c.newCat) && (
                        <div className="text-[11px]">
                          <p className="text-gray-400"><span className="font-black uppercase">Now:</span> {p.category || '— none —'}{p.subcategory ? ` › ${p.subcategory}` : ''}</p>
                          {c.newCat ? (
                            <p className="text-amber-700 font-black">→ {c.newCat.category}{c.newCat.subcategory ? ` › ${c.newCat.subcategory}` : ''} <span className="font-bold">(new — approve above)</span></p>
                          ) : (
                            <div className="flex gap-1.5 mt-0.5 flex-wrap items-center">
                              <span className="text-gray-400 font-black">→</span>
                              <select value={r.category || ''} onChange={e => setRow(p._id, { category: e.target.value, subcategory: '', newCategory: null })}
                                className="border border-gray-200 rounded-lg px-1.5 py-1 text-[11px] font-bold focus:border-[#FA5600] outline-none bg-white">
                                {mains.map((m: any) => <option key={m._id} value={m.name}>{m.name}</option>)}
                              </select>
                              <select value={r.subcategory || ''} onChange={e => setRow(p._id, { subcategory: e.target.value })}
                                className="border border-gray-200 rounded-lg px-1.5 py-1 text-[11px] font-bold focus:border-[#FA5600] outline-none bg-white">
                                <option value="">{subOptions.length ? '— no sub-category —' : 'None'}</option>
                                {subOptions.map((sc: any) => <option key={sc._id} value={sc.name}>{sc.name}</option>)}
                              </select>
                            </div>
                          )}
                        </div>
                      )}
                      {doAge && (r.ageGroups?.length ?? 0) > 0 && (
                        <div className="text-[11px]">
                          <p className="text-gray-400"><span className="font-black uppercase">Age now:</span> {ageLabelOf(p.ageGroups) || '— not set —'}</p>
                          <div className="mt-1"><AgeChips value={r.ageGroups || []} onChange={v => setRow(p._id, { ageGroups: v })} /></div>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
              {reviewList.length === 0 && <p className="text-xs text-gray-400 text-center py-8">{checkedOk > 0 ? `Nothing to change: all ${checkedOk} checked products already have the right category${effectiveAgeNote}.` : `Nothing could be checked. ${Object.values(errors)[0] ? String(Object.values(errors)[0]).slice(0, 220) : ''}`}</p>}
            </>
          )}

          {phase === 'saving' && (
            <div className="py-6 text-center">
              <Loader2 className="w-7 h-7 text-[#FA5600] mx-auto mb-3 animate-spin" />
              <p className="text-sm font-black text-gray-700">Saving changes…</p>
              <p className="text-xs text-gray-400 mt-1 font-bold">Please don't close this window</p>
            </div>
          )}

          {phase === 'done' && (
            <div className="py-8 text-center">
              <Check className="w-9 h-9 text-green-600 mx-auto mb-2" />
              <p className="text-sm font-black text-gray-800">{saveInfo.ok} product{saveInfo.ok === 1 ? '' : 's'} updated</p>
              {saveInfo.created.length > 0 && <p className="text-xs text-gray-500 mt-1 font-bold">Created: {saveInfo.created.join(', ')}</p>}
              <p className="text-xs text-gray-500 mt-1 font-bold">{saveInfo.checked} product{saveInfo.checked === 1 ? '' : 's'} noted as checked — they will be skipped next time.</p>
              {saveInfo.reviewed > saveInfo.checked && <p className="text-xs text-red-600 mt-1 font-bold">{saveInfo.reviewed - saveInfo.checked} could not be noted as checked, so they would be checked again. This usually means api/products.js on your site is not the latest version yet — upload it and redeploy.</p>}
              {saveInfo.failed > 0 && <p className="text-xs text-red-500 mt-1">{saveInfo.failed} could not be saved — run the check again for those.</p>}
            </div>
          )}
        </div>

        <div className="p-4 border-t border-gray-100 flex gap-2 justify-end">
          {phase === 'setup' && <button onClick={run} disabled={list.length === 0 || (!doCategory && !doAge)}
            className="px-5 py-2.5 bg-[#FA5600] text-white font-black uppercase tracking-widest text-xs rounded-xl hover:bg-[#E04A00] transition disabled:opacity-50">Check {list.length} products</button>}
          {phase === 'running' && <button onClick={() => { stopRef.current = true; }}
            className="px-5 py-2.5 border-2 border-gray-200 text-gray-600 font-black uppercase tracking-widest text-xs rounded-xl hover:border-red-400 hover:text-red-500 transition">Stop after this batch</button>}
          {phase === 'review' && <>
            <button onClick={onClose} className="px-4 py-2.5 border-2 border-gray-200 text-gray-600 font-black uppercase tracking-widest text-xs rounded-xl">Discard (nothing is noted)</button>
            <button onClick={save} disabled={picked.size === 0 && Object.keys(results).length === 0}
              className="px-5 py-2.5 bg-[#FA5600] text-white font-black uppercase tracking-widest text-xs rounded-xl hover:bg-[#E04A00] transition disabled:opacity-50">{picked.size > 0 ? `Save ${picked.size} change${picked.size === 1 ? '' : 's'} & mark ${Object.keys(results).length} as checked` : `Mark ${Object.keys(results).length} as checked`}</button>
          </>}
          {phase === 'done' && <button onClick={onClose} className="px-5 py-2.5 bg-[#FA5600] text-white font-black uppercase tracking-widest text-xs rounded-xl">Close</button>}
        </div>
      </div>
    </div>
  );
}

// ── Mass rewrite of product descriptions (AI) ─────────────────────────────
// Writes new descriptions for the products currently shown (respects search + filters), lets you review and
// edit every one, and only saves the ones you tick. Nothing is changed until you press Save.
function BulkDescriptionModal({ products, onClose, onApplied }: {
  products: Product[]; onClose: () => void; onApplied: (updates: { id: string; description: string }[]) => void;
}) {
  const [onlyMissing, setOnlyMissing] = useState(false);
  const [phase, setPhase] = useState<'setup' | 'generating' | 'review' | 'saving' | 'done'>('setup');
  const [results, setResults] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [saveInfo, setSaveInfo] = useState({ ok: 0, failed: 0 });
  const stopRef = useRef(false);

  const list = products.filter(p => p.name?.trim() && (!onlyMissing || (p.description || '').trim().length < 40));
  const reviewList = list.filter(p => results[p._id] !== undefined);
  const missingCount = list.filter(p => results[p._id] === undefined).length;

  const generate = async () => {
    stopRef.current = false; setPhase('generating');
    const todo = list.filter(p => results[p._id] === undefined);
    setProgress({ done: 0, total: todo.length });
    const acc = { ...results }; const errs: Record<string, string> = {};
    for (let i = 0; i < todo.length; i += 8) {
      if (stopRef.current) break;
      const chunk = todo.slice(i, i + 8);
      try {
        const res = await fetch('/api/products?invoiceDescriptions=true', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ items: chunk.map(p => ({ id: p._id, name: p.name, hint: '', imageUrl: getImg(p) })) }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `Server error (${res.status})`);
        chunk.forEach(p => {
          const d = data.descriptions?.[p._id];
          if (d) acc[p._id] = d; else errs[p._id] = 'The AI returned nothing for this product';
        });
      } catch (e: any) {
        const msg = e?.message || 'Network error';
        chunk.forEach(p => { errs[p._id] = msg; });
        if (/limit|quota/i.test(msg)) stopRef.current = true; // free AI limit hit — stop instead of failing every batch
      }
      setResults({ ...acc }); setErrors({ ...errs });
      setProgress({ done: Math.min(i + 8, todo.length), total: todo.length });
      if (i + 8 < todo.length && !stopRef.current) await new Promise(r => setTimeout(r, 3000)); // gentle on the free AI limit
    }
    setPicked(new Set(Object.keys(acc)));
    setPhase('review');
  };

  const saveSelected = async () => {
    setPhase('saving');
    let ok = 0, failed = 0; const applied: { id: string; description: string }[] = [];
    for (const id of Array.from(picked)) {
      const description = (results[id] || '').trim();
      if (!description) continue;
      try {
        const res = await fetch('/api/products', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, description }) });
        if (!res.ok) throw new Error();
        ok++; applied.push({ id, description });
      } catch { failed++; }
      setSaveInfo({ ok, failed });
    }
    onApplied(applied);
    setSaveInfo({ ok, failed });
    setPhase('done');
  };

  const busy = phase === 'generating' || phase === 'saving';
  const toggle = (id: string) => setPicked(prev => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  return (
    <div className="fixed inset-0 z-[100] bg-black/60 flex items-center justify-center p-4" onClick={() => !busy && onClose()}>
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-3xl max-h-[92vh] flex flex-col" onClick={e => e.stopPropagation()}>
        <div className="p-4 border-b border-gray-100 flex items-start justify-between gap-3">
          <div>
            <p className="text-sm font-black uppercase tracking-widest text-gray-800 flex items-center gap-2"><Wand2 className="w-4 h-4 text-[#FA5600]" /> Rewrite descriptions with AI</p>
            <p className="text-[11px] text-gray-400 mt-0.5">AI looks at each product's name and main picture. Nothing is saved until you review and press Save.</p>
          </div>
          <button onClick={onClose} disabled={busy} className="text-gray-400 hover:text-gray-700 text-lg leading-none disabled:opacity-40">✕</button>
        </div>

        <div className="p-4 overflow-y-auto flex-1 space-y-3">
          {phase === 'setup' && (
            <>
              <div className="bg-orange-50 border border-orange-200 rounded-xl p-3 text-xs text-gray-700">
                <p className="font-black">{list.length} product{list.length === 1 ? '' : 's'} will be rewritten</p>
                <p className="mt-1 text-gray-500">This is the list currently shown on the page. To rewrite only one category or search result, close this, set the filter, and open this again. To rewrite everything, reset all filters first.</p>
              </div>
              <label className="flex items-start gap-2 text-xs text-gray-600 cursor-pointer">
                <input type="checkbox" checked={onlyMissing} onChange={e => setOnlyMissing(e.target.checked)} className="mt-0.5 accent-[#FA5600]" />
                <span>Only products with no description, or a very short one</span>
              </label>
              <p className="text-[11px] text-gray-400">
                About {Math.ceil(list.length / 8)} AI request{Math.ceil(list.length / 8) === 1 ? '' : 's'} (8 products each) · roughly {Math.max(1, Math.ceil((list.length / 8) * 8 / 60))} minute{Math.ceil((list.length / 8) * 8 / 60) === 1 ? '' : 's'}. If Google's free daily limit runs out, it stops and you can continue later.
              </p>
            </>
          )}

          {phase === 'generating' && (
            <div className="py-6 text-center">
              <Loader2 className="w-7 h-7 text-[#FA5600] mx-auto mb-3 animate-spin" />
              <p className="text-sm font-black text-gray-700">Writing descriptions… {progress.done} / {progress.total}</p>
              <div className="w-full bg-gray-100 rounded-full h-2.5 mt-3"><div className="bg-[#FA5600] h-2.5 rounded-full transition-all" style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%` }} /></div>
            </div>
          )}

          {phase === 'review' && (
            <>
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <p className="text-xs font-black text-gray-600">{reviewList.length} written · {picked.size} selected{missingCount > 0 ? ` · ${missingCount} not written` : ''}</p>
                <div className="flex gap-2">
                  <button onClick={() => setPicked(new Set(reviewList.map(p => p._id)))} className="text-[10px] font-black uppercase px-2.5 py-1.5 rounded-lg bg-gray-100 text-gray-600 hover:bg-gray-200">Select all</button>
                  <button onClick={() => setPicked(new Set())} className="text-[10px] font-black uppercase px-2.5 py-1.5 rounded-lg bg-gray-100 text-gray-600 hover:bg-gray-200">Select none</button>
                </div>
              </div>
              {missingCount > 0 && (
                <div className="bg-red-50 border border-red-200 rounded-xl p-3 text-xs text-red-600">
                  {missingCount} product{missingCount === 1 ? '' : 's'} could not be written{Object.values(errors)[0] ? ` — ${String(Object.values(errors)[0]).slice(0, 200)}` : ''}.
                  <button onClick={generate} className="ml-2 font-black underline">Try the missing ones again</button>
                </div>
              )}
              {reviewList.map(p => (
                <div key={p._id} className={`border rounded-xl p-3 flex gap-3 ${picked.has(p._id) ? 'border-[#FA5600]/40 bg-orange-50/30' : 'border-gray-200'}`}>
                  <input type="checkbox" checked={picked.has(p._id)} onChange={() => toggle(p._id)} className="mt-1 w-4 h-4 accent-[#FA5600] shrink-0" />
                  {getImg(p) && <img src={getImg(p) || undefined} alt="" className="w-14 h-14 rounded-lg object-cover border border-gray-100 shrink-0" />}
                  <div className="flex-1 min-w-0">
                    <p className="text-xs font-black text-gray-800 truncate">{p.name}</p>
                    <p className="text-[10px] text-gray-400 line-clamp-2 mt-0.5"><span className="font-black uppercase">Now:</span> {(p.description || '').trim() || '— empty —'}</p>
                    <textarea value={results[p._id]} rows={3} onChange={e => setResults(r => ({ ...r, [p._id]: e.target.value }))}
                      className="w-full mt-1.5 text-[11px] border border-gray-200 rounded-lg px-2 py-1.5 focus:border-[#FA5600] outline-none resize-y" />
                  </div>
                </div>
              ))}
              {reviewList.length === 0 && <p className="text-xs text-gray-400 text-center py-8">No descriptions were written. {Object.values(errors)[0] ? String(Object.values(errors)[0]).slice(0, 220) : ''}</p>}
            </>
          )}

          {phase === 'saving' && (
            <div className="py-6 text-center">
              <Loader2 className="w-7 h-7 text-[#FA5600] mx-auto mb-3 animate-spin" />
              <p className="text-sm font-black text-gray-700">Saving… {saveInfo.ok + saveInfo.failed} / {picked.size}</p>
            </div>
          )}

          {phase === 'done' && (
            <div className="py-8 text-center">
              <Check className="w-9 h-9 text-green-600 mx-auto mb-2" />
              <p className="text-sm font-black text-gray-800">{saveInfo.ok} description{saveInfo.ok === 1 ? '' : 's'} saved</p>
              {saveInfo.failed > 0 && <p className="text-xs text-red-500 mt-1">{saveInfo.failed} could not be saved — try those again.</p>}
            </div>
          )}
        </div>

        <div className="p-4 border-t border-gray-100 flex gap-2 justify-end">
          {phase === 'setup' && <button onClick={generate} disabled={list.length === 0}
            className="px-5 py-2.5 bg-[#FA5600] text-white font-black uppercase tracking-widest text-xs rounded-xl hover:bg-[#E04A00] transition disabled:opacity-50">Write {list.length} descriptions</button>}
          {phase === 'generating' && <button onClick={() => { stopRef.current = true; }}
            className="px-5 py-2.5 border-2 border-gray-200 text-gray-600 font-black uppercase tracking-widest text-xs rounded-xl hover:border-red-400 hover:text-red-500 transition">Stop after this batch</button>}
          {phase === 'review' && <>
            <button onClick={onClose} className="px-4 py-2.5 border-2 border-gray-200 text-gray-600 font-black uppercase tracking-widest text-xs rounded-xl">Discard</button>
            <button onClick={saveSelected} disabled={picked.size === 0}
              className="px-5 py-2.5 bg-[#FA5600] text-white font-black uppercase tracking-widest text-xs rounded-xl hover:bg-[#E04A00] transition disabled:opacity-50">Save {picked.size} description{picked.size === 1 ? '' : 's'}</button>
          </>}
          {phase === 'done' && <button onClick={onClose} className="px-5 py-2.5 bg-[#FA5600] text-white font-black uppercase tracking-widest text-xs rounded-xl">Close</button>}
        </div>
      </div>
    </div>
  );
}

export function ProductManagerEmbed() {
  const [allProducts, setAllProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  // Filters
  const [search, setSearch] = useState('');
  // Smart search (the same engine the shop uses, plus supplier names): any related word, any word order, spelling mistakes, Hindi/Hinglish, ages
  const [smart, setSmart] = useState<{ q: string; ids: string[]; terms: string[]; usedAI: boolean } | null>(null);
  useEffect(() => {
    const q = search.trim();
    if (q.length < 2) { setSmart(null); return; }
    let cancel = false;
    const t = setTimeout(() => {
      fetch(`/api/products?smartSearch=true&adminView=true&q=${encodeURIComponent(q)}`).then(r => r.json())
        .then(d => { if (!cancel && Array.isArray(d.ids)) setSmart({ q, ids: d.ids, terms: d.terms || [], usedAI: !!d.usedAI }); }).catch(() => {});
    }, 300);
    return () => { cancel = true; clearTimeout(t); };
  }, [search]);
  // Suppliers and the products bought from each (built from the purchase orders)
  const [suppliers, setSuppliers] = useState<{ name: string; productIds: string[] }[]>([]);
  const [filterSupplier, setFilterSupplier] = useState('');
  useEffect(() => { fetch('/api/products?supplierList=true&adminView=true').then(r => r.json()).then(d => setSuppliers(Array.isArray(d.suppliers) ? d.suppliers : [])).catch(() => {}); }, []);
  const [filterCategory, setFilterCategory] = useState('');
  const [filterImage, setFilterImage] = useState<'all' | 'has' | 'none'>('all');
  const [filterQuality, setFilterQuality] = useState<'all' | Quality | 'unchecked'>('all');
  const [checkProg, setCheckProg] = useState<{ done: number; total: number } | null>(null);
  useSizeVersion(); // re-run the filters whenever more picture sizes become known
  const [filterDiscount, setFilterDiscount] = useState<'all' | 'yes' | 'no'>('all');
  const [filterCatSet, setFilterCatSet] = useState<'all' | 'has' | 'none'>('all');
  const [priceMin, setPriceMin] = useState('');
  const [priceMax, setPriceMax] = useState('');
  const [showFilters, setShowFilters] = useState(false);

  // Edit modal
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);

  // View: grid or list
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');

  // Add new product inline state
  const [showAdd, setShowAdd] = useState(false);

  // Remove-duplicates modal
  const [showDedupe, setShowDedupe] = useState(false);

  // Mass rewrite of descriptions modal
  const [showBulkDesc, setShowBulkDesc] = useState(false);
  const [showAiOrg, setShowAiOrg] = useState(false);
  const [showSupImg, setShowSupImg] = useState(false);
  const [filterAge, setFilterAge] = useState<string>('all');
  const [filterAi, setFilterAi] = useState<'all' | 'checked' | 'unchecked'>('all');   // reviewed by "Organise with AI" yet?

  // High-resolution picture finder (one product / many products)
  const [hdProduct, setHdProduct] = useState<Product | null>(null);
  const [showBulkHd, setShowBulkHd] = useState(false);
  const applyHdUpdates = useCallback((updated: Product[]) => {
    const m = new Map(updated.map(p => [p._id, p]));
    setAllProducts(prev => prev.map(p => m.has(p._id) ? { ...p, ...m.get(p._id)! } : p));
  }, []);

  useEffect(() => {
    // NOTE: the API caps `limit` at 100 per request no matter what we ask for,
    // so a single fetch (even with limit=1000) silently drops any product
    // past #100 in the newest-first sort. Page through until hasMore is false.
    async function fetchAllProducts() {
      let all: any[] = [];
      let page = 1;
      let hasMore = true;
      while (hasMore) {
        const r = await fetch(`/api/products?page=${page}&limit=100&adminView=true`);
        const d = await r.json().catch(() => ({}));
        const batch = Array.isArray(d) ? d : Array.isArray(d?.products) ? d.products : [];
        all = all.concat(batch);
        hasMore = Array.isArray(d) ? false : !!d?.hasMore;
        page++;
      }
      return all;
    }

    Promise.all([
      fetchAllProducts().catch(() => []),
      fetch('/api/categories').then(r => r.json()).catch(() => []),
    ]).then(([productList, cats]) => {
      setAllProducts(productList);
      setCategories(Array.isArray(cats) ? cats : []);
      setLoading(false);
    });
  }, []);

  const parentCategories = categories.filter((c: any) => !c.parentId);

  // Reads the real size of every product's picture (6 at a time) so quality can be shown and filtered everywhere
  const checkAllSizes = async () => {
    const urls = Array.from(new Set(allProducts.map(getImg).filter((u): u is string => !!u && !getKnownSize(u))));
    if (urls.length === 0 || checkProg) return;
    setCheckProg({ done: 0, total: urls.length });
    let idx = 0, done = 0;
    const worker = async () => { while (idx < urls.length) { const u = urls[idx++]; await measureImage(u); setCheckProg({ done: ++done, total: urls.length }); } };
    await Promise.all(Array.from({ length: 6 }, worker));
    setCheckProg(null);
  };
  const qualityCounts = { good: 0, fair: 0, low: 0, unchecked: 0, none: 0 };
  allProducts.forEach(p => { const u = getImg(p); if (!u) { qualityCounts.none++; return; } const q = qualityOf(getKnownSize(u)); if (q) qualityCounts[q]++; else qualityCounts.unchecked++; });

  // ── Filter logic ─────────────────────────────────────────────────────────
  const smartActive = !!smart && smart.q === search.trim() && search.trim().length >= 2;
  const smartRank = smartActive ? new Map(smart!.ids.map((id, i) => [id, i])) : null;
  const supplierIds = filterSupplier ? new Set(suppliers.find(x => x.name === filterSupplier)?.productIds || []) : null;
  const filteredBase = allProducts.filter(p => {
    if (search.trim()) {
      if (smartRank) { if (!smartRank.has(p._id)) return false; }
      else {   // until the smart results arrive, plain word matching keeps the list responsive
        const q = search.toLowerCase();
        if (!p.name?.toLowerCase().includes(q) && !p.category?.toLowerCase().includes(q) && !p.subcategory?.toLowerCase().includes(q) && !((p as any).altNames || []).some((a: string) => String(a).toLowerCase().includes(q))) return false;
      }
    }
    if (supplierIds && !supplierIds.has(p._id)) return false;
    if (filterCategory && p.category !== filterCategory) return false;
    if (filterImage === 'has' && !getImg(p)) return false;
    if (filterImage === 'none' && getImg(p)) return false;
    if (filterQuality !== 'all') {
      const u = getImg(p);
      const q = u ? qualityOf(getKnownSize(u)) : null;
      if (filterQuality === 'unchecked') { if (!u || q) return false; }
      else if (q !== filterQuality) return false;
    }
    if (filterDiscount === 'yes' && !hasDiscount(p)) return false;
    if (filterDiscount === 'no' && hasDiscount(p)) return false;
    if (filterCatSet === 'has' && !p.category?.trim()) return false;
    if (filterCatSet === 'none' && p.category?.trim()) return false;
    if (filterAi === 'checked' && !p.aiOrganizedAt) return false;
    if (filterAi === 'unchecked' && p.aiOrganizedAt) return false;
    if (filterAge === 'none' && p.ageGroups?.length) return false;
    if (filterAge !== 'all' && filterAge !== 'none' && !(p.ageGroups || []).includes(filterAge)) return false;
    const price = getOrigPrice(p);
    if (priceMin && price < Number(priceMin)) return false;
    if (priceMax && price > Number(priceMax)) return false;
    return true;
  });
  const filtered = smartRank ? [...filteredBase].sort((a, b) => (smartRank.get(a._id) ?? 1e9) - (smartRank.get(b._id) ?? 1e9)) : filteredBase;   // best match first

  // ── Group by category ─────────────────────────────────────────────────────
  const grouped: Record<string, Product[]> = {};
  filtered.forEach(p => {
    const cat = p.category || 'Uncategorized';
    if (!grouped[cat]) grouped[cat] = [];
    grouped[cat].push(p);
  });
  const groupKeys = Object.keys(grouped).sort();

  // ── Callbacks ──────────────────────────────────────────────────────────────
  const handleSaved = useCallback((updated: Product) => {
    setAllProducts(prev => prev.map(p => p._id === updated._id ? updated : p));
    setEditingProduct(null);
  }, []);

  const handleDeleted = useCallback((id: string) => {
    setAllProducts(prev => prev.filter(p => p._id !== id));
    setEditingProduct(null);
  }, []);

  const handleProductAdded = useCallback((newProduct: Product) => {
    setAllProducts(prev => [newProduct, ...prev]);
    setShowAdd(false);
  }, []);

  const handleDedupeDeleted = useCallback((deletedIds: string[]) => {
    const idSet = new Set(deletedIds);
    setAllProducts(prev => prev.filter(p => !idSet.has(p._id)));
  }, []);

  const activeFiltersCount = [
    filterCategory !== '',
    filterImage !== 'all',
    filterQuality !== 'all',
    filterDiscount !== 'all',
    priceMin !== '',
    priceMax !== '',
    filterCatSet !== 'all',
    filterAge !== 'all',
    filterAi !== 'all',
    filterSupplier !== '',
  ].filter(Boolean).length;

  const resetFilters = () => {
    setFilterCategory('');
    setFilterImage('all');
    setFilterQuality('all');
    setFilterDiscount('all');
    setPriceMin('');
    setPriceMax('');
    setSearch('');
    setFilterCatSet('all');
    setFilterAge('all');
    setFilterAi('all');
    setFilterSupplier('');
  };

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <div className="space-y-4">

      {/* ── Top Bar ── */}
      <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4">
        <div className="flex items-center gap-3 flex-wrap">

          {/* Search */}
          <div className="relative flex-1 min-w-[180px]">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search by name, any related word, Hindi word, or supplier..."
              className="w-full pl-9 pr-9 py-2.5 border-2 border-gray-200 rounded-xl text-sm font-bold focus:border-[#FA5600] outline-none transition"
            />
            {smartActive && smart!.terms.length > 0 && <p className="absolute left-1 top-full mt-0.5 text-[10px] text-gray-400 font-bold whitespace-nowrap">AI also looked for: {smart!.terms.join(', ')}</p>}
            {search && (
              <button
                onClick={() => setSearch('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 w-5 h-5 flex items-center justify-center rounded-full bg-gray-200 hover:bg-gray-300 text-gray-500 hover:text-gray-700 transition">
                <X className="w-3 h-3" />
              </button>
            )}
          </div>

          {/* Filter toggle */}
          <button
            onClick={() => setShowFilters(v => !v)}
            className={`flex items-center gap-2 px-4 py-2.5 rounded-xl border-2 text-sm font-black uppercase tracking-widest transition
              ${showFilters || activeFiltersCount > 0 ? 'border-[#FA5600] bg-orange-50 text-[#FA5600]' : 'border-gray-200 text-gray-500 hover:border-[#FA5600] hover:text-[#FA5600]'}`}>
            <SlidersHorizontal className="w-4 h-4" />
            Filters
            {activeFiltersCount > 0 && (
              <span className="bg-[#FA5600] text-white text-[9px] font-black w-4 h-4 rounded-full flex items-center justify-center">
                {activeFiltersCount}
              </span>
            )}
          </button>

          {/* Fill pictures from a supplier's website */}
          <button
            onClick={() => setShowSupImg(true)}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl border-2 border-gray-200 text-gray-500 hover:border-[#FA5600] hover:text-[#FA5600] text-sm font-black uppercase tracking-widest transition">
            <ImageIcon className="w-4 h-4" />
            Pictures from Supplier
          </button>

          {/* Organise categories + age groups (AI) */}
          <button
            onClick={() => setShowAiOrg(true)}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl border-2 border-gray-200 text-gray-500 hover:border-[#FA5600] hover:text-[#FA5600] text-sm font-black uppercase tracking-widest transition">
            <Tag className="w-4 h-4" />
            Organise with AI
          </button>

          {/* Rewrite descriptions (AI) */}
          <button
            onClick={() => setShowBulkDesc(true)}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl border-2 border-gray-200 text-gray-500 hover:border-[#FA5600] hover:text-[#FA5600] text-sm font-black uppercase tracking-widest transition">
            <Wand2 className="w-4 h-4" />
            Rewrite Descriptions
          </button>

          {/* High-resolution pictures */}
          <button
            onClick={() => setShowBulkHd(true)}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl border-2 border-gray-200 text-gray-500 hover:border-[#FA5600] hover:text-[#FA5600] text-sm font-black uppercase tracking-widest transition">
            <ImagePlus className="w-4 h-4" />
            Find HD Pictures
          </button>

          {/* Remove Duplicates */}
          <button
            onClick={() => setShowDedupe(true)}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl border-2 border-gray-200 text-gray-500 hover:border-red-400 hover:text-red-500 text-sm font-black uppercase tracking-widest transition">
            <Copy className="w-4 h-4" />
            Remove Duplicates
          </button>

          {/* Add Product */}
          <button
            onClick={() => setShowAdd(v => !v)}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#FA5600] hover:bg-[#E04A00] text-white text-sm font-black uppercase tracking-widest transition shadow-sm shadow-orange-200">
            <Plus className="w-4 h-4" />
            Add Product
          </button>
        </div>

        {showSupImg && (
          <SupplierImagesModal
            products={filtered}
            onClose={() => setShowSupImg(false)}
            onApplied={(updates) => {
              const m = new Map(updates.map(u => [u.id, u.imageUrl]));
              setAllProducts(prev => prev.map(p => {
                const url = m.get(p._id); if (!url) return p;
                const rest = getAllImages(p).filter(u => u !== url);
                return { ...p, image: url, imageUrl: url, imageUrls: [url, ...rest] };
              }));
            }}
          />
        )}

        {showAiOrg && (
          <AiOrganizeModal
            products={filtered}
            categories={categories}
            onClose={() => setShowAiOrg(false)}
            onApplied={(updates, categoriesChanged, reviewed) => {
              const m = new Map(updates.map(u => [u.id, u]));
              const notedTasks = new Map<string, { category: boolean; age: boolean; name: boolean; keywords: boolean }>();
              (reviewed?.groups || []).forEach(g => g.ids.forEach(id => notedTasks.set(id, g.tasks)));
              setAllProducts(prev => prev.map(p => {
                const u = m.get(p._id);
                let np: Product = p;
                if (u) np = { ...np, ...(u.category !== undefined ? { category: u.category, subcategory: u.subcategory || '' } : {}), ...(u.ageGroups !== undefined ? { ageGroups: u.ageGroups } : {}), ...(u.name ? { name: u.name } : {}), ...(u.keywords ? { searchKeywords: u.keywords } : {}) };
                const nt = notedTasks.get(p._id);
                if (nt) np = { ...np, aiOrganizedAt: new Date().toISOString(), aiOrganizedTasks: { ...(np.aiOrganizedTasks || {}), ...(nt.category ? { category: true } : {}), ...(nt.age ? { age: true } : {}), ...(nt.name ? { name: true } : {}), ...(nt.keywords ? { keywords: true } : {}) } };
                return np;
              }));
              if (categoriesChanged) fetch('/api/categories').then(r => r.json()).then(c => setCategories(Array.isArray(c) ? c : [])).catch(() => {});
            }}
          />
        )}

        {showBulkDesc && (
          <BulkDescriptionModal
            products={filtered}
            onClose={() => setShowBulkDesc(false)}
            onApplied={(updates) => {
              const m = new Map(updates.map(u => [u.id, u.description]));
              setAllProducts(prev => prev.map(p => m.has(p._id) ? { ...p, description: m.get(p._id) } : p));
            }}
          />
        )}

        {showBulkHd && (
          <BulkHdImageModal products={filtered} onClose={() => setShowBulkHd(false)} onApplied={applyHdUpdates} />
        )}

        {hdProduct && (
          <HdImageModal product={hdProduct} onClose={() => setHdProduct(null)} onApplied={(p) => applyHdUpdates([p])} />
        )}

        {showDedupe && (
          <DedupeModal
            onClose={() => setShowDedupe(false)}
            onDeleted={handleDedupeDeleted}
          />
        )}

        {/* Filter Row */}
        {showFilters && (
          <div className="mt-4 pt-4 border-t border-gray-100 space-y-3">
            {/* Category pills */}
            <div>
              <p className="text-[10px] font-black uppercase tracking-widest text-gray-400 mb-2">Category</p>
              <div className="flex flex-wrap gap-2">
                <FilterPill label="All" active={filterCategory === ''} onClick={() => setFilterCategory('')} />
                {parentCategories.map((cat: any) => (
                  <FilterPill key={cat._id} label={cat.name} active={filterCategory === cat.name} onClick={() => setFilterCategory(cat.name)} />
                ))}
              </div>
            </div>

            <div className="flex flex-wrap gap-4">
              {/* Image filter */}
              <div>
                <p className="text-[10px] font-black uppercase tracking-widest text-gray-400 mb-2">Image</p>
                <div className="flex gap-2">
                  <FilterPill label="All" active={filterImage === 'all'} onClick={() => setFilterImage('all')} />
                  <FilterPill label="Has Image" active={filterImage === 'has'} onClick={() => setFilterImage('has')} />
                  <FilterPill label="No Image" active={filterImage === 'none'} onClick={() => setFilterImage('none')} />
                </div>
              </div>

              {/* Picture quality filter */}
              <div>
                <p className="text-[10px] font-black uppercase tracking-widest text-gray-400 mb-2">Picture Quality</p>
                <div className="flex flex-wrap gap-2 items-center">
                  <FilterPill label="Any" active={filterQuality === 'all'} onClick={() => setFilterQuality('all')} />
                  <FilterPill label={`Low · under ${QUALITY_LOW}px (${qualityCounts.low})`} active={filterQuality === 'low'} onClick={() => setFilterQuality('low')} />
                  <FilterPill label={`Fair (${qualityCounts.fair})`} active={filterQuality === 'fair'} onClick={() => setFilterQuality('fair')} />
                  <FilterPill label={`Good · ${QUALITY_GOOD}px+ (${qualityCounts.good})`} active={filterQuality === 'good'} onClick={() => setFilterQuality('good')} />
                  {qualityCounts.unchecked > 0 && <FilterPill label={`Not checked (${qualityCounts.unchecked})`} active={filterQuality === 'unchecked'} onClick={() => setFilterQuality('unchecked')} />}
                  {qualityCounts.unchecked > 0 && (
                    <button onClick={checkAllSizes} disabled={!!checkProg}
                      className="text-[10px] font-black uppercase tracking-widest px-3 py-1.5 rounded-full bg-orange-50 text-[#FA5600] hover:bg-[#FA5600] hover:text-white transition disabled:opacity-60">
                      {checkProg ? `Checking ${checkProg.done}/${checkProg.total}…` : `Check all pictures (${qualityCounts.unchecked})`}
                    </button>
                  )}
                </div>
              </div>

              {/* Discount filter */}
              <div>
                <p className="text-[10px] font-black uppercase tracking-widest text-gray-400 mb-2">Discount</p>
                <div className="flex gap-2">
                  <FilterPill label="All" active={filterDiscount === 'all'} onClick={() => setFilterDiscount('all')} />
                  <FilterPill label="On Sale" active={filterDiscount === 'yes'} onClick={() => setFilterDiscount('yes')} />
                  <FilterPill label="Full Price" active={filterDiscount === 'no'} onClick={() => setFilterDiscount('no')} />
                </div>
              </div>

              {/* Category set filter */}
              <div>
                <p className="text-[10px] font-black uppercase tracking-widest text-gray-400 mb-2">Category Set</p>
                <div className="flex gap-2">
                  <FilterPill label="All" active={filterCatSet === 'all'} onClick={() => setFilterCatSet('all')} />
                  <FilterPill label="Has Category" active={filterCatSet === 'has'} onClick={() => setFilterCatSet('has')} />
                  <FilterPill label="No Category" active={filterCatSet === 'none'} onClick={() => setFilterCatSet('none')} />
                </div>
              </div>

              {/* Age group filter */}
              <div>
                <p className="text-[10px] font-black uppercase tracking-widest text-gray-400 mb-2">Age Group</p>
                <div className="flex gap-2 flex-wrap">
                  <FilterPill label="All" active={filterAge === 'all'} onClick={() => setFilterAge('all')} />
                  {AGE_GROUPS.map(a => <FilterPill key={a.key} label={a.label} active={filterAge === a.key} onClick={() => setFilterAge(a.key)} />)}
                  <FilterPill label="No age set" active={filterAge === 'none'} onClick={() => setFilterAge('none')} />
                </div>
              </div>

              {/* Supplier (products bought from them, from the purchase orders) */}
              <div>
                <p className="text-[10px] font-black uppercase tracking-widest text-gray-400 mb-2">Supplier</p>
                <select value={filterSupplier} onChange={e => setFilterSupplier(e.target.value)}
                  className="w-full border-2 border-gray-200 rounded-xl px-3 py-2 text-xs font-bold focus:border-[#FA5600] outline-none bg-white">
                  <option value="">All suppliers</option>
                  {suppliers.map(sp => <option key={sp.name} value={sp.name}>{sp.name} ({sp.productIds.length} products)</option>)}
                </select>
                <p className="text-[10px] text-gray-400 mt-1">Based on your purchase orders. You can also type a supplier's name in the search box.</p>
              </div>

              {/* Organise with AI progress */}
              <div>
                <p className="text-[10px] font-black uppercase tracking-widest text-gray-400 mb-2">Organise with AI</p>
                <div className="flex gap-2 flex-wrap">
                  <FilterPill label="All" active={filterAi === 'all'} onClick={() => setFilterAi('all')} />
                  <FilterPill label={`Checked (${allProducts.filter(p => p.aiOrganizedAt).length})`} active={filterAi === 'checked'} onClick={() => setFilterAi('checked')} />
                  <FilterPill label={`Not checked yet (${allProducts.filter(p => !p.aiOrganizedAt).length})`} active={filterAi === 'unchecked'} onClick={() => setFilterAi('unchecked')} />
                </div>
              </div>

              {/* Price range */}
              <div>
                <p className="text-[10px] font-black uppercase tracking-widest text-gray-400 mb-2">Price Range (₹)</p>
                <div className="flex items-center gap-2">
                  <input type="number" value={priceMin} onChange={e => setPriceMin(e.target.value)}
                    placeholder="Min" className="w-20 border-2 border-gray-200 rounded-xl px-2 py-1.5 text-xs font-bold focus:border-[#FA5600] outline-none" />
                  <span className="text-gray-400 text-xs font-bold">—</span>
                  <input type="number" value={priceMax} onChange={e => setPriceMax(e.target.value)}
                    placeholder="Max" className="w-20 border-2 border-gray-200 rounded-xl px-2 py-1.5 text-xs font-bold focus:border-[#FA5600] outline-none" />
                </div>
              </div>
            </div>

            {activeFiltersCount > 0 && (
              <button onClick={resetFilters}
                className="flex items-center gap-1.5 text-xs text-gray-400 hover:text-red-500 font-black uppercase tracking-widest transition">
                <RotateCcw className="w-3 h-3" /> Reset all filters
              </button>
            )}
          </div>
        )}
      </div>

      {/* ── Stats Bar ── */}
      <div className="flex items-center justify-between px-1">
        <p className="text-xs font-black uppercase tracking-widest text-gray-400">
          {loading ? 'Loading...' : `${filtered.length} product${filtered.length !== 1 ? 's' : ''} · ${groupKeys.length} categor${groupKeys.length !== 1 ? 'ies' : 'y'}`}
        </p>
        <div className="flex gap-1">
          {(['grid', 'list'] as const).map(mode => (
            <button key={mode} onClick={() => setViewMode(mode)}
              className={`px-3 py-1.5 rounded-xl text-xs font-black uppercase tracking-widest transition
                ${viewMode === mode ? 'bg-gray-900 text-white' : 'bg-white border border-gray-200 text-gray-400 hover:border-gray-400'}`}>
              {mode === 'grid' ? '⊞' : '≡'} {mode}
            </button>
          ))}
        </div>
      </div>

      {/* ── Add Product Form (inline) ── */}
      {showAdd && (
        <AddProductInline
          categories={categories}
          onAdded={handleProductAdded}
          onClose={() => setShowAdd(false)}
        />
      )}

      {/* ── Loading ── */}
      {loading && (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
          {[...Array(8)].map((_, i) => (
            <div key={i} className="bg-white rounded-2xl border border-gray-100 overflow-hidden animate-pulse">
              <div className="aspect-square bg-gray-100" />
              <div className="p-3 space-y-2">
                <div className="h-3 bg-gray-100 rounded-full w-3/4" />
                <div className="h-2 bg-gray-100 rounded-full w-1/2" />
              </div>
            </div>
          ))}
        </div>
      )}

      {/* ── Empty State ── */}
      {!loading && filtered.length === 0 && (
        <div className="bg-white rounded-2xl border border-gray-100 p-16 text-center">
          <div className="text-5xl mb-4">🔍</div>
          <p className="text-sm font-black uppercase tracking-widest text-gray-400">No products found</p>
          <p className="text-xs text-gray-400 mt-1">Try adjusting your filters or search query</p>
          {activeFiltersCount > 0 && (
            <button onClick={resetFilters} className="mt-4 text-xs text-[#FA5600] font-black uppercase tracking-widest hover:underline">
              Reset filters
            </button>
          )}
        </div>
      )}

      {/* ── Product Groups ── */}
      {!loading && groupKeys.map(cat => (
        <div key={cat}>
          {/* Category header */}
          <div className="flex items-center gap-3 mb-3">
            <div className="w-8 h-8 bg-orange-50 rounded-xl flex items-center justify-center shrink-0">
              <Tag className="w-4 h-4 text-[#FA5600]" />
            </div>
            <h3 className="text-sm font-black uppercase tracking-widest text-gray-900">{cat}</h3>
            <span className="bg-gray-100 text-gray-500 text-[10px] font-black px-2 py-0.5 rounded-full">{grouped[cat].length}</span>
            <div className="flex-1 h-px bg-gray-200" />
          </div>

          {viewMode === 'grid' ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 mb-6">
              {grouped[cat].map(p => (
                <ProductCard key={p._id} product={p} onEdit={() => setEditingProduct(p)} onFindHd={() => setHdProduct(p)} />
              ))}
            </div>
          ) : (
            <div className="space-y-1 mb-6">
              {grouped[cat].map(p => (
                <ListRow key={p._id} product={p} onEdit={() => setEditingProduct(p)} onFindHd={() => setHdProduct(p)} />
              ))}
            </div>
          )}
        </div>
      ))}

      {/* ── Edit Modal ── */}
      {editingProduct && (
        <EditModal
          product={editingProduct}
          categories={categories}
          onClose={() => setEditingProduct(null)}
          onSaved={handleSaved}
          onDeleted={handleDeleted}
        />
      )}
    </div>
  );
}

// ─── List Row View ────────────────────────────────────────────────────────────

function ListRow({ product, onEdit, onFindHd }: { product: Product; onEdit: () => void; onFindHd?: () => void }) {
  const img = getImg(product);
  const disc = discountPct(product);
  return (
    <div className="bg-white rounded-xl border border-gray-100 hover:border-orange-200 transition flex items-center gap-3 px-4 py-3 group">
      {img ? (
        <img src={img} alt={product.name} onLoad={e => rememberSize(img, e.currentTarget.naturalWidth, e.currentTarget.naturalHeight)} className="w-10 h-10 rounded-xl object-cover border border-gray-100 shrink-0" />
      ) : (
        <div className="w-10 h-10 rounded-xl bg-gray-100 flex items-center justify-center shrink-0">
          <ImageIcon className="w-4 h-4 text-gray-300" />
        </div>
      )}
      <div className="flex-1 min-w-0">
        <p className="text-sm font-black text-gray-900 truncate">{product.name}</p>
        <p className="text-[10px] text-gray-400 font-bold">{product.category}{product.subcategory ? ` › ${product.subcategory}` : ''}{product.ageGroups?.length ? ` · 🎂 ${ageLabelOf(product.ageGroups)}` : ''}</p>
      </div>
      {img && <QualityBadge url={img} className="shrink-0 hidden sm:inline-block" />}
      <div className="text-right shrink-0 mr-3">
        {hasDiscount(product) ? (
          <div className="flex items-center gap-1.5 justify-end">
            <span className="text-sm font-black text-[#FA5600]">{fmt(product.discountedPrice)}</span>
            <span className="text-[10px] text-gray-400 line-through">{fmt(product.originalPrice)}</span>
            <span className="text-[9px] bg-orange-100 text-[#FA5600] font-black px-1.5 py-0.5 rounded-full">-{disc}%</span>
          </div>
        ) : (
          <span className="text-sm font-black text-gray-900">{fmt(product.originalPrice)}</span>
        )}
      </div>
      {onFindHd && (
        <button type="button" title="Find a high-resolution picture" onClick={(e) => { e.stopPropagation(); onFindHd(); }}
          className="shrink-0 w-8 h-8 flex items-center justify-center bg-gray-100 hover:bg-[#FA5600] text-gray-600 hover:text-white rounded-xl transition">
          <ImagePlus className="w-4 h-4" />
        </button>
      )}
      {img && (
        <button type="button" title="Download image(s)"
          onClick={(e) => { e.stopPropagation(); downloadProductImages(product); }}
          className="shrink-0 w-8 h-8 flex items-center justify-center bg-gray-100 hover:bg-[#FA5600] text-gray-600 hover:text-white rounded-xl transition">
          <Download className="w-4 h-4" />
        </button>
      )}
      <button onClick={onEdit}
        className="shrink-0 flex items-center gap-1.5 px-3 py-1.5 bg-orange-50 hover:bg-[#FA5600] text-[#FA5600] hover:text-white rounded-xl transition text-xs font-black uppercase tracking-widest">
        <Pencil className="w-3 h-3" /> Edit
      </button>
    </div>
  );
}

// ─── Add Product Inline ───────────────────────────────────────────────────────

function AddProductInline({
  categories,
  onAdded,
  onClose,
}: {
  categories: any[];
  onAdded: (p: Product) => void;
  onClose: () => void;
}) {
  const [formData, setFormData] = useState({
    name: '', originalPrice: '', discountedPrice: '',
    category: '', subcategory: '', ageGroups: [] as string[], description: '', videoUrl: ''
  });
  const [subcategories, setSubcategories] = useState<any[]>([]);
  // Pictures added by link — they sit in the "Current Images" strip, exactly like the Edit form
  const [addedImageUrls, setAddedImageUrls] = useState<string[]>([]);
  const [imageFiles, setImageFiles] = useState<(File | null)[]>([null, null, null]);
  const [imagePreviews, setImagePreviews] = useState<(string | null)[]>([null, null, null]);
  const [uploading, setUploading] = useState(false);
  const [success, setSuccess] = useState(false);
  const [videoUrlError, setVideoUrlError] = useState('');
  const [embedUrl, setEmbedUrl] = useState<string | null>(null);
  // Open by default on a new product so the picture and video options are right there
  const [showMore, setShowMore] = useState(true);
  const imageInputRefs = [useRef<HTMLInputElement>(null), useRef<HTMLInputElement>(null), useRef<HTMLInputElement>(null)];

  // ── Add a picture by link, or paste a copied picture (Ctrl+V) — same as the Edit form ──
  const [imgLink, setImgLink] = useState('');
  const [linkBusy, setLinkBusy] = useState(false);
  const [imgMsg, setImgMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const addImageFromLink = async () => {
    const link = imgLink.trim();
    if (!link) return;
    setLinkBusy(true); setImgMsg(null);
    try {
      const res = await fetch('/api/products?imageFromLink=true', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: link, name: formData.name || 'toy', clean: false }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.imageUrl) throw new Error(data.error || 'Could not use that link');
      setAddedImageUrls(prev => [...prev, data.imageUrl]);
      setImgLink(''); setShowMore(true);
      setImgMsg({ ok: true, text: 'Picture added — press Add Product to keep it.' });
    } catch (e: any) {
      setImgMsg({ ok: false, text: e.message || 'Something went wrong' });
    } finally {
      setLinkBusy(false);
    }
  };

  // Shrink big screenshots before they are uploaded on Add
  const shrinkPasted = (file: File): Promise<File> => new Promise(resolve => {
    const url = URL.createObjectURL(file); const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * scale); c.height = Math.round(img.naturalHeight * scale);
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
      c.toBlob(b => resolve(b ? new File([b], 'pasted.jpg', { type: 'image/jpeg' }) : file), 'image/jpeg', 0.9);
    };
    img.onerror = () => { URL.revokeObjectURL(url); resolve(file); };
    img.src = url;
  });

  const addPastedImage = async (file: File) => {
    const slot = imageFiles.findIndex(f => !f);
    if (slot === -1) { setImgMsg({ ok: false, text: 'All 3 "Add New Images" slots are full — remove one first.' }); return; }
    const small = await shrinkPasted(file);
    setImageFiles(prev => { const n = [...prev]; n[slot] = small; return n; });
    setImagePreviews(prev => { const n = [...prev]; n[slot] = URL.createObjectURL(small); return n; });
    setShowMore(true);
    setImgMsg({ ok: true, text: 'Pasted picture added — press Add Product to keep it.' });
  };

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const file = Array.from(e.clipboardData?.items || []).find(i => i.kind === 'file' && i.type.startsWith('image/'))?.getAsFile();
      if (file) { e.preventDefault(); addPastedImage(file); }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [imageFiles]);

  const parentCategories = categories.filter((c: any) => !c.parentId);

  useEffect(() => {
    if (!formData.category) { setSubcategories([]); return; }
    const sel = categories.find((c: any) => c.name === formData.category);
    if (sel) setSubcategories(categories.filter((c: any) => c.parentId === String(sel._id)));
    else setSubcategories([]);
  }, [formData.category, categories]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
    const { name, value } = e.target;
    setFormData(prev => ({ ...prev, [name]: value, ...(name === 'category' ? { subcategory: '' } : {}) }));
    if (name === 'videoUrl') { setVideoUrlError(''); setEmbedUrl(null); }
  };

  const handleImageChange = (index: number, e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const nf = [...imageFiles]; const np = [...imagePreviews];
      nf[index] = file; np[index] = URL.createObjectURL(file);
      setImageFiles(nf); setImagePreviews(np);
    }
  };

  const removeNewImage = (index: number) => {
    const nf = [...imageFiles]; const np = [...imagePreviews];
    nf[index] = null; np[index] = null;
    setImageFiles(nf); setImagePreviews(np);
    if (imageInputRefs[index].current) imageInputRefs[index].current!.value = '';
  };

  const removeAddedImage = (index: number) => {
    const updated = [...addedImageUrls]; updated.splice(index, 1);
    setAddedImageUrls(updated);
  };

  const handlePreviewVideo = () => {
    const url = formData.videoUrl.trim();
    if (!url) { setVideoUrlError('Please enter a video URL first.'); return; }
    const embed = getEmbedUrl(url) || (isDirectVideo(url) ? url : null);
    if (!embed) { setVideoUrlError('Could not embed this URL. Supported: YouTube, Facebook, Instagram, TikTok, or a direct video file (.mp4).'); return; }
    setVideoUrlError('');
    setEmbedUrl(embed);
  };

  const uploadImage = async (file: File): Promise<string> => {
    const res = await fetch('/api/upload', { method: 'POST', body: file, headers: { 'Content-Type': file.type } });
    const data = await res.json();
    if (!data.url) throw new Error('Upload failed');
    return data.url;
  };

  const handleSubmit = async () => {
    if (!formData.name || !formData.originalPrice || !formData.category) {
      alert('Please fill in Name, Category and Original Price.'); return;
    }
    if (formData.videoUrl && !getEmbedUrl(formData.videoUrl) && !isDirectVideo(formData.videoUrl)) {
      setVideoUrlError('Could not embed this URL.'); setShowMore(true);
      return;
    }
    setUploading(true);
    try {
      const newUrls: string[] = [];
      for (let i = 0; i < imageFiles.length; i++) {
        if (imageFiles[i]) newUrls.push(await uploadImage(imageFiles[i]!));
      }
      const imageUrls = [...addedImageUrls, ...newUrls];
      const res = await fetch('/api/products', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...formData, imageUrl: imageUrls[0] || '', image: imageUrls[0] || '', imageUrls }),
      });
      if (!res.ok) throw new Error('Failed to save');
      const data = await res.json();
      setSuccess(true);
      setTimeout(() => {
        onAdded({ _id: data._id || data.id, ...formData, imageUrl: imageUrls[0] || '', imageUrls } as Product);
      }, 800);
    } catch {
      alert('Failed to add product. Please try again.');
    } finally {
      setUploading(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[100] flex">
      {/* Backdrop */}
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />

      {/* Panel */}
      <div className="relative ml-auto h-full w-full max-w-xl bg-white shadow-2xl flex flex-col overflow-hidden animate-slide-in">

        {/* Header */}
        <div className="flex items-center gap-3 px-5 py-4 border-b border-gray-100 shrink-0">
          <div className="w-10 h-10 bg-[#FA5600] rounded-xl flex items-center justify-center shrink-0">
            <Plus className="w-5 h-5 text-white" />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-xs font-black uppercase tracking-widest text-[#FA5600]">New Product</p>
            <p className="text-sm font-black text-gray-900">Add to Database</p>
          </div>
          <button onClick={onClose} className="w-8 h-8 flex items-center justify-center rounded-xl hover:bg-gray-100 text-gray-500 transition">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-5 py-5 space-y-5">

          {/* Name */}
          <div>
            <label className="block text-[10px] font-black uppercase tracking-widest text-gray-500 mb-1.5">Product Name *</label>
            <input type="text" name="name" value={formData.name} onChange={handleChange}
              className="w-full border-2 border-gray-200 rounded-xl p-3 text-sm font-bold focus:border-[#FA5600] outline-none transition" />
          </div>

          {/* Category / Subcategory */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[10px] font-black uppercase tracking-widest text-gray-500 mb-1.5">Category *</label>
              <select name="category" value={formData.category} onChange={handleChange}
                className="w-full border-2 border-gray-200 rounded-xl p-3 text-sm font-bold focus:border-[#FA5600] outline-none transition bg-white">
                <option value="">Select</option>
                {parentCategories.map((cat: any) => <option key={cat._id} value={cat.name}>{cat.name}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-black uppercase tracking-widest text-gray-500 mb-1.5">Subcategory</label>
              <select name="subcategory" value={formData.subcategory} onChange={handleChange}
                disabled={subcategories.length === 0}
                className="w-full border-2 border-gray-200 rounded-xl p-3 text-sm font-bold focus:border-[#FA5600] outline-none transition bg-white disabled:bg-gray-50 disabled:text-gray-400">
                <option value="">{subcategories.length === 0 ? 'None' : 'Select'}</option>
                {subcategories.map((sub: any) => <option key={sub._id} value={sub.name}>{sub.name}</option>)}
              </select>
            </div>
          </div>

          {/* Age group (customers can filter the shop by this) */}
          <div>
            <label className="block text-[10px] font-black uppercase tracking-widest text-gray-500 mb-1.5">Age Group <span className="normal-case font-bold text-gray-400">(tick all that suit — shown as a shop filter)</span></label>
            <AgeChips value={formData.ageGroups} onChange={v => setFormData(prev => ({ ...prev, ageGroups: v }))} />
          </div>

          {/* Prices */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[10px] font-black uppercase tracking-widest text-gray-500 mb-1.5">Original Price *</label>
              <input type="number" name="originalPrice" value={formData.originalPrice} onChange={handleChange}
                onBlur={e => setFormData(prev => ({ ...prev, originalPrice: roundToNearest5(e.target.value) }))}
                className="w-full border-2 border-gray-200 rounded-xl p-3 text-sm font-bold focus:border-[#FA5600] outline-none transition" />
            </div>
            <div>
              <label className="block text-[10px] font-black uppercase tracking-widest text-gray-500 mb-1.5">Discounted Price</label>
              <input type="number" name="discountedPrice" value={formData.discountedPrice} onChange={handleChange}
                onBlur={e => setFormData(prev => ({ ...prev, discountedPrice: roundToNearest5(e.target.value) }))}
                className="w-full border-2 border-gray-200 rounded-xl p-3 text-sm font-bold focus:border-[#FA5600] outline-none transition" />
            </div>
          </div>

          {/* Description */}
          <div>
            <label className="block text-[10px] font-black uppercase tracking-widest text-gray-500 mb-1.5">Description</label>
            <textarea name="description" value={formData.description} onChange={handleChange} rows={3}
              className="w-full border-2 border-gray-200 rounded-xl p-3 text-sm font-bold focus:border-[#FA5600] outline-none transition resize-none" />
          </div>

          {/* Collapsible: Images + Video (same as the Edit form) */}
          <div className="border-2 border-gray-100 rounded-xl overflow-hidden">
            <button
              onClick={() => setShowMore(v => !v)}
              className="w-full flex items-center justify-between px-4 py-3 bg-gray-50 hover:bg-gray-100 transition text-left">
              <span className="text-[10px] font-black uppercase tracking-widest text-gray-500">
                Images & Video
                {(addedImageUrls.length > 0 || imageFiles.some(Boolean) || formData.videoUrl) && (
                  <span className="ml-2 bg-[#FA5600] text-white text-[8px] px-1.5 py-0.5 rounded-full">✓</span>
                )}
              </span>
              <ChevronDown className={`w-4 h-4 text-gray-400 transition-transform ${showMore ? 'rotate-180' : ''}`} />
            </button>

            {showMore && (
              <div className="px-4 py-4 space-y-4">

                {/* Images added by link */}
                {addedImageUrls.length > 0 && (
                  <div>
                    <label className="block text-[10px] font-black uppercase tracking-widest text-gray-500 mb-2">Current Images</label>
                    <div className="flex gap-2 flex-wrap">
                      {addedImageUrls.map((url, i) => (
                        <div key={i} className="relative w-20 h-20 rounded-xl border-2 border-gray-200 overflow-hidden group/img">
                          <img src={url} alt={`Image ${i + 1}`} className="w-full h-full object-cover" />
                          <button onClick={() => removeAddedImage(i)}
                            className="absolute inset-0 bg-black/0 group-hover/img:bg-black/40 transition flex items-center justify-center">
                            <X className="w-4 h-4 text-white opacity-0 group-hover/img:opacity-100 transition" />
                          </button>
                          <button type="button" title="Download this image"
                            onClick={(e) => { e.stopPropagation(); downloadImage(url, addedImageUrls.length > 1 ? `${safeFileName(formData.name || 'product')}-${i + 1}` : safeFileName(formData.name || 'product')); }}
                            className="absolute top-1 left-1 z-10 w-6 h-6 bg-white/90 hover:bg-[#FA5600] text-gray-700 hover:text-white rounded-full shadow flex items-center justify-center transition-colors">
                            <Download className="w-3 h-3" />
                          </button>
                          {i === 0 && (
                            <span className="absolute bottom-0 left-0 right-0 bg-[#FA5600] text-white text-[8px] font-black text-center py-0.5 uppercase tracking-widest">Main</span>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Add New Images */}
                <div>
                  <label className="block text-[10px] font-black uppercase tracking-widest text-gray-500 mb-2">
                    Add New Images <span className="text-gray-400 normal-case font-bold tracking-normal">(up to 3)</span>
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    {[0, 1, 2].map((index) => (
                      <div key={index}>
                        <div onClick={() => imageInputRefs[index].current?.click()}
                          className="cursor-pointer border-2 border-dashed border-gray-200 rounded-xl text-center hover:border-[#FA5600] hover:bg-orange-50/50 transition aspect-square flex items-center justify-center relative overflow-hidden">
                          {imagePreviews[index] ? (
                            <>
                              <img src={imagePreviews[index]!} alt="" className="w-full h-full object-cover" />
                              <button onClick={(e) => { e.stopPropagation(); removeNewImage(index); }}
                                className="absolute top-1 right-1 bg-red-500 text-white rounded-full w-5 h-5 flex items-center justify-center shadow hover:bg-red-600">
                                <X className="w-2.5 h-2.5" />
                              </button>
                            </>
                          ) : (
                            <div className="flex flex-col items-center gap-1">
                              <Upload className="w-5 h-5 text-gray-300" />
                              <p className="text-[9px] text-gray-400 font-black uppercase">Add</p>
                            </div>
                          )}
                        </div>
                        <input ref={imageInputRefs[index]} type="file" accept="image/png,image/jpeg,image/webp"
                          onChange={(e) => handleImageChange(index, e)} className="hidden" />
                      </div>
                    ))}
                  </div>
                  <p className="text-[10px] text-gray-400 mt-1.5">⭐ First image is main display image</p>

                  {/* Add by link / paste */}
                  <div className="mt-3 space-y-1.5">
                    <label className="block text-[10px] font-black uppercase tracking-widest text-gray-500">Add image by link</label>
                    <div className="flex gap-2">
                      <input type="url" value={imgLink} onChange={e => setImgLink(e.target.value)} disabled={linkBusy}
                        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addImageFromLink(); } }}
                        placeholder="Paste an image link (or product page link)"
                        className="flex-1 border-2 border-gray-200 focus:border-[#FA5600] rounded-xl px-3 py-2 text-xs font-bold outline-none transition" />
                      <button type="button" onClick={addImageFromLink} disabled={linkBusy || !imgLink.trim()}
                        className="px-3 py-2 bg-[#FA5600] text-white text-[10px] font-black uppercase tracking-widest rounded-xl disabled:opacity-50">
                        {linkBusy ? 'Adding…' : 'Add'}
                      </button>
                    </div>
                    <p className="text-[10px] text-gray-400">Or copy a picture anywhere and press <b>Ctrl+V</b> in this window to paste it into the next free slot above.</p>
                    {imgMsg && <p className={`text-[11px] font-bold ${imgMsg.ok ? 'text-green-600' : 'text-red-500'}`}>{imgMsg.text}</p>}
                  </div>
                </div>

                {/* Video URL */}
                <div>
                  <label className="block text-[10px] font-black uppercase tracking-widest text-gray-500 mb-1.5">
                    Product Video URL <span className="text-gray-400 normal-case font-bold tracking-normal">(Optional)</span>
                  </label>
                  <div className="flex gap-2">
                    <input type="url" name="videoUrl" value={formData.videoUrl} onChange={handleChange}
                      placeholder="YouTube, Facebook, Instagram, TikTok or a video file (.mp4)..."
                      className={`flex-1 border-2 rounded-xl p-3 text-sm font-bold outline-none transition ${videoUrlError ? 'border-red-400' : 'border-gray-200 focus:border-[#FA5600]'}`} />
                    <button onClick={handlePreviewVideo}
                      className="shrink-0 bg-gray-100 hover:bg-[#FA5600] hover:text-white text-gray-600 text-xs font-black px-3 rounded-xl transition uppercase tracking-widest">
                      Preview
                    </button>
                  </div>
                  {videoUrlError && <p className="text-red-500 text-xs mt-1 font-bold">{videoUrlError}</p>}
                  {embedUrl && (
                    <div className="mt-3 rounded-xl overflow-hidden border border-gray-200 bg-black">
                      <div className="bg-gray-800 text-white text-[10px] px-3 py-1.5 flex items-center justify-between font-black uppercase tracking-widest">
                        <span>📺 Preview</span>
                        <button onClick={() => { setEmbedUrl(null); setFormData(f => ({ ...f, videoUrl: '' })); }} className="text-gray-400 hover:text-white">✕</button>
                      </div>
                      {isDirectVideo(embedUrl) ? (
                        <video src={embedUrl} controls loop playsInline className="w-full max-h-[420px] bg-black" />
                      ) : (
                        <div className="relative w-full" style={{ paddingTop: '56.25%' }}>
                          <iframe src={embedUrl} className="absolute top-0 left-0 w-full h-full"
                            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                            allowFullScreen frameBorder="0" />
                        </div>
                      )}
                    </div>
                  )}
                </div>

              </div>
            )}
          </div>

        </div>

        {/* Footer Buttons */}
        <div className="px-5 py-4 border-t border-gray-100 flex gap-3 shrink-0 bg-white">
          <button onClick={onClose}
            className="flex-1 bg-gray-100 text-gray-700 font-black py-3 rounded-xl hover:bg-gray-200 transition text-sm uppercase tracking-widest">
            Cancel
          </button>
          <button onClick={handleSubmit} disabled={uploading}
            className={`flex-1 font-black py-3 rounded-xl transition text-sm uppercase tracking-widest flex items-center justify-center gap-2 disabled:opacity-60
              ${success ? 'bg-green-500 text-white' : 'bg-[#FA5600] hover:bg-[#E04A00] text-white shadow-lg shadow-orange-200'}`}>
            {uploading ? (
              <><span className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin" /> Uploading...</>
            ) : success ? (
              <><Check className="w-4 h-4" /> Product Added!</>
            ) : (
              <><Plus className="w-4 h-4" /> Add Product</>
            )}
          </button>
        </div>
      </div>

      <style>{`
        @keyframes slideIn {
          from { transform: translateX(100%); opacity: 0; }
          to { transform: translateX(0); opacity: 1; }
        }
        .animate-slide-in { animation: slideIn 0.25s cubic-bezier(0.16, 1, 0.3, 1); }
      `}</style>
    </div>,
    document.body
  );
}

export default ProductManagerEmbed;
