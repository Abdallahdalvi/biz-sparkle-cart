import { codAdvanceOverride, followUpAdvanceForOrder } from "@/lib/cod-follow-up";
import { createFileRoute } from "@tanstack/react-router";
import {
  type Dispatch,
  type SetStateAction,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import { supabase } from "@/integrations/supabase/client";
import { formatINR } from "@/lib/format";
import { toast } from "sonner";
import { getStorefrontCms, inferProductBrand, orderProducts, PRODUCTS } from "@/lib/products";
import {
  CONDITION_GRADES,
  PRODUCT_CONDITIONS,
  displayProductCondition,
  productCondition,
} from "@/lib/product-condition";
import { useServerFn } from "@tanstack/react-start";
import { type StockVariant } from "@/lib/inventory";
import { ProductFilters } from "@/components/admin/ProductFilters";
import {
  adminProductBrand,
  DEFAULT_ADMIN_PRODUCT_FILTERS,
  filterAdminProducts,
  hasAdminProductFilters,
} from "@/lib/admin-product-filters";
import { ProductSources } from "@/components/admin/ProductSources";
import { supplierRetailPrice } from "@/lib/supplier-pricing";
import {
  createProduct,
  updateProduct,
  updateProductStatus,
  deleteProduct,
  updateProductOrder,
} from "@/lib/admin.functions";

interface ProductMetadata {
  badge?: string;
  cost_price_paise?: number;
  gst_rate?: number;
  wholesale_gst_rate?: number;
  packaging_cost_paise?: number;
  delivery_estimate?: string;
  condition?: string;
  condition_grade?: string;
  specs?: Array<{ label: string; value: string }>;
  variants?: StockVariant[];
  images?: string[];
  videos?: Array<{ title: string; url: string }>;
  faqs?: Array<{ question: string; answer: string }>;
  supplier_import?: { source?: string; source_price_paise?: number; [key: string]: unknown };
  supplier_price_paise?: number;
  cod_advance_override_paise?: number;
  [key: string]: unknown;
}

interface Row {
  id: string;
  slug: string;
  name: string;
  tagline: string | null;
  description?: string | null;
  price_paise: number;
  cod_advance_paise: number;
  compare_at_paise: number | null;
  stock: number;
  is_active: boolean;
  category_id: string | null;
  metadata: ProductMetadata;
}
interface Category {
  id: string;
  name: string;
  slug: string;
}

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

function advanceForProduct(product: Row) {
  return followUpAdvanceForOrder(product.price_paise, [
    codAdvanceOverride(product.metadata.cod_advance_override_paise),
  ]);
}

function AdvanceOverrideField({ amount }: { amount?: number }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-bold">COD advance override (₹)</span>
      <input
        name="cod_advance_override"
        type="number"
        min="0.01"
        step="0.01"
        defaultValue={amount === undefined ? "" : amount / 100}
        placeholder="Automatic"
        className="w-full border border-outline-variant/40 px-3 py-2 text-sm"
      />
      <span className="mt-1 block text-xs text-on-surface-variant">
        Leave blank to use the automatic COD advance. Phone prices include this amount.
      </span>
    </label>
  );
}

function readAdvanceOverride(form: FormData) {
  const value = String(form.get("cod_advance_override") ?? "").trim();
  return value === "" ? undefined : Math.round(Number(value) * 100);
}

type ProductVideo = { title: string; url: string };

function fileAsDataUrl(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Could not read ${file.name}`));
    reader.onload = () => resolve(String(reader.result || ""));
    reader.readAsDataURL(file);
  });
}

async function uploadProductMedia(file: File, kind: "images" | "videos") {
  const extension =
    file.name.split(".").pop()?.toLowerCase() || (kind === "images" ? "jpg" : "mp4");
  const path = `${kind}/${Date.now()}-${crypto.randomUUID()}.${extension}`;
  const { error } = await supabase.storage.from("product-images").upload(path, file);

  if (!error) {
    return supabase.storage.from("product-images").getPublicUrl(path).data.publicUrl;
  }

  if (kind === "images") return fileAsDataUrl(file);
  throw new Error(`Video upload failed: ${error.message}`);
}

function moveEntry<T>(items: T[], from: number, to: number) {
  if (from < 0 || from >= items.length || to < 0 || to >= items.length) return items;
  const copy = [...items];
  const [entry] = copy.splice(from, 1);
  copy.splice(to, 0, entry);
  return copy;
}

function ProductMediaEditor({
  images,
  setImages,
  videos,
  setVideos,
}: {
  images: string[];
  setImages: Dispatch<SetStateAction<string[]>>;
  videos: ProductVideo[];
  setVideos: Dispatch<SetStateAction<ProductVideo[]>>;
}) {
  const [uploading, setUploading] = useState<"images" | "videos" | null>(null);
  const [draggedImage, setDraggedImage] = useState<number | null>(null);

  async function uploadImages(files: FileList | null) {
    if (!files?.length) return;
    setUploading("images");
    try {
      const urls = await Promise.all(
        Array.from(files).map((file) => uploadProductMedia(file, "images")),
      );
      setImages((current) => [...current.filter(Boolean), ...urls]);
      toast.success(`${urls.length} image${urls.length === 1 ? "" : "s"} added.`);
    } catch (error) {
      toast.error(errorMessage(error, "Unable to upload the selected images"));
    } finally {
      setUploading(null);
    }
  }

  async function uploadVideos(files: FileList | null) {
    if (!files?.length) return;
    setUploading("videos");
    try {
      const selected = Array.from(files);
      const urls = await Promise.all(selected.map((file) => uploadProductMedia(file, "videos")));
      setVideos((current) => [
        ...current,
        ...urls.map((url, index) => ({ title: selected[index].name.replace(/\.[^.]+$/, ""), url })),
      ]);
      toast.success(`${urls.length} video${urls.length === 1 ? "" : "s"} added.`);
    } catch (error) {
      toast.error(errorMessage(error, "Unable to upload the selected videos"));
    } finally {
      setUploading(null);
    }
  }

  return (
    <div className="bg-white p-4 md:p-6 shopify-border space-y-6">
      <div>
        <h4 className="text-xs font-bold uppercase tracking-widest text-primary">
          3. Product Media
        </h4>
        <p className="mt-1 text-[11px] text-on-surface-variant">
          The first photo is the cover shown in the store, product page and catalog feed. Drag
          photos to reorder, or use the position controls on mobile. Save the product to apply
          changes.
        </p>
      </div>

      <div className="space-y-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-widest text-primary">Images</p>
            <p className="mt-1 text-xs text-on-surface-variant">
              Add three distinct photos with at least 720 pixels on the shorter side.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <label className="cursor-pointer bg-emerald-50 px-3 py-2 text-[10px] font-bold uppercase tracking-wider text-emerald-800 hover:bg-emerald-100">
              {uploading === "images" ? "Uploading…" : "Bulk upload images"}
              <input
                type="file"
                accept="image/*"
                multiple
                disabled={uploading !== null}
                onChange={(event) => {
                  void uploadImages(event.target.files);
                  event.currentTarget.value = "";
                }}
                className="sr-only"
              />
            </label>
            <button
              type="button"
              onClick={() => setImages((current) => [...current, ""])}
              className="border border-outline-variant/50 px-3 py-2 text-[10px] font-bold uppercase tracking-wider text-primary"
            >
              Add image URL
            </button>
          </div>
        </div>

        {images.length === 0 ? (
          <p className="border border-dashed border-outline-variant p-6 text-center text-xs text-on-surface-variant">
            No product images yet.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            {images.map((image, index) => (
              <div
                key={index}
                onDragOver={(event) => {
                  if (draggedImage !== null) event.preventDefault();
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  if (draggedImage !== null)
                    setImages((current) => moveEntry(current, draggedImage, index));
                  setDraggedImage(null);
                }}
                className={`flex min-w-0 gap-3 rounded border p-3 ${index === 0 ? "border-primary bg-primary/5" : "border-outline-variant/40"} ${draggedImage === index ? "opacity-50" : ""}`}
              >
                <div className="h-28 w-28 flex-shrink-0 overflow-hidden bg-white shopify-border">
                  {image ? (
                    <img
                      src={image}
                      alt={`Product preview ${index + 1}`}
                      className="h-full w-full object-contain"
                      draggable={false}
                    />
                  ) : (
                    <span className="flex h-full items-center justify-center text-[9px] text-on-surface-variant">
                      URL
                    </span>
                  )}
                </div>
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      draggable
                      aria-label={`Drag photo ${index + 1} to reorder`}
                      onDragStart={(event) => {
                        event.dataTransfer.setData("text/plain", String(index));
                        event.dataTransfer.effectAllowed = "move";
                        setDraggedImage(index);
                      }}
                      onDragEnd={() => setDraggedImage(null)}
                      className="cursor-grab rounded border border-outline-variant/40 px-2 py-1 text-xs active:cursor-grabbing"
                    >
                      ⠿
                    </button>
                    <span className="text-xs font-bold">
                      {index === 0 ? "★ Cover / hero photo" : `Photo ${index + 1}`}
                    </span>
                    {index > 0 && image && (
                      <button
                        type="button"
                        onClick={() => setImages((current) => moveEntry(current, index, 0))}
                        className="rounded bg-primary px-2 py-1 text-[11px] font-bold text-white"
                      >
                        Make cover
                      </button>
                    )}
                  </div>
                  <label className="flex items-center gap-2 text-xs">
                    Position
                    <select
                      value={index}
                      aria-label={`Position of photo ${index + 1}`}
                      onChange={(event) =>
                        setImages((current) =>
                          moveEntry(current, index, Number(event.target.value)),
                        )
                      }
                      className="rounded border border-outline-variant/40 px-2 py-1"
                    >
                      {images.map((_, position) => (
                        <option key={position} value={position}>
                          {position + 1}
                          {position === 0 ? " — Cover" : ""}
                        </option>
                      ))}
                    </select>
                  </label>
                  <details className="text-[11px] text-on-surface-variant">
                    <summary className="cursor-pointer">Edit image URL</summary>
                    <input
                      value={image}
                      onChange={(event) =>
                        setImages((current) =>
                          current.map((value, i) => (i === index ? event.target.value : value)),
                        )
                      }
                      placeholder="https://… image URL"
                      className="w-full border border-outline-variant/40 px-3 py-2 text-xs font-mono"
                    />
                  </details>
                  <div className="flex flex-wrap gap-2 text-[10px] font-bold uppercase tracking-wider">
                    <button
                      type="button"
                      disabled={index === 0}
                      onClick={() => setImages((current) => moveEntry(current, index, index - 1))}
                      className="disabled:opacity-30"
                    >
                      ← Earlier
                    </button>
                    <button
                      type="button"
                      disabled={index === images.length - 1}
                      onClick={() => setImages((current) => moveEntry(current, index, index + 1))}
                      className="disabled:opacity-30"
                    >
                      Later →
                    </button>
                    <button
                      type="button"
                      onClick={() => setImages((current) => current.filter((_, i) => i !== index))}
                      className="ml-auto text-destructive"
                    >
                      Remove
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="space-y-3 border-t border-outline-variant/30 pt-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-[11px] font-bold uppercase tracking-widest text-primary">
            Product videos
          </p>
          <div className="flex flex-wrap gap-2">
            <label className="cursor-pointer bg-blue-50 px-3 py-2 text-[10px] font-bold uppercase tracking-wider text-blue-800 hover:bg-blue-100">
              {uploading === "videos" ? "Uploading…" : "Upload video"}
              <input
                type="file"
                accept="video/mp4,video/webm,video/ogg"
                multiple
                disabled={uploading !== null}
                onChange={(event) => {
                  void uploadVideos(event.target.files);
                  event.currentTarget.value = "";
                }}
                className="sr-only"
              />
            </label>
            <button
              type="button"
              onClick={() =>
                setVideos((current) => [...current, { title: "Product video", url: "" }])
              }
              className="border border-outline-variant/50 px-3 py-2 text-[10px] font-bold uppercase tracking-wider text-primary"
            >
              Add video URL
            </button>
          </div>
        </div>
        {videos.map((video, index) => (
          <div
            key={index}
            className="grid grid-cols-1 gap-2 border border-outline-variant/40 p-3 md:grid-cols-[0.7fr_1.3fr_auto] md:items-center"
          >
            <input
              value={video.title}
              onChange={(event) =>
                setVideos((current) =>
                  current.map((value, i) =>
                    i === index ? { ...value, title: event.target.value } : value,
                  ),
                )
              }
              placeholder="Video title"
              className="border border-outline-variant/40 px-3 py-2 text-xs"
            />
            <input
              value={video.url}
              onChange={(event) =>
                setVideos((current) =>
                  current.map((value, i) =>
                    i === index ? { ...value, url: event.target.value } : value,
                  ),
                )
              }
              placeholder="YouTube or direct MP4/WebM URL"
              className="min-w-0 border border-outline-variant/40 px-3 py-2 text-xs font-mono"
            />
            <button
              type="button"
              onClick={() => setVideos((current) => current.filter((_, i) => i !== index))}
              className="px-2 py-2 text-[10px] font-bold uppercase text-destructive"
            >
              Remove
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

export const Route = createFileRoute("/admin/products")({
  validateSearch: (search: Record<string, unknown>): { edit?: string } => ({
    edit: typeof search.edit === "string" && search.edit.length <= 160 ? search.edit : undefined,
  }),
  component: AdminProducts,
});

function AdminProducts() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [cats, setCats] = useState<Category[]>([]);
  const [showNew, setShowNew] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Row | null>(null);
  const { edit } = Route.useSearch();
  const navigate = Route.useNavigate();
  const currentEditor = edit && rows ? rows.find((row) => row.slug === edit) : editingProduct;
  const closeEditor = useCallback(() => {
    setEditingProduct(null);
    if (edit) void navigate({ search: {}, replace: true });
  }, [edit, navigate]);
  const updateStatusFn = useServerFn(updateProductStatus);
  const deleteProdFn = useServerFn(deleteProduct);
  const updateOrderFn = useServerFn(updateProductOrder);
  const [savingOrder, setSavingOrder] = useState(false);
  const [filters, setFilters] = useState({ ...DEFAULT_ADMIN_PRODUCT_FILTERS });
  const filtered = hasAdminProductFilters(filters);
  const visibleRows = useMemo(() => filterAdminProducts(rows || [], filters), [rows, filters]);
  const brands = useMemo(
    () => [...new Set((rows || []).map(adminProductBrand))].sort((a, b) => a.localeCompare(b)),
    [rows],
  );
  const rowPositions = useMemo(
    () => new Map((rows || []).map((row, index) => [row.id, index])),
    [rows],
  );

  async function refresh() {
    const [{ data, error }, cms] = await Promise.all([
      supabase
        .from("products")
        .select(
          "id, slug, name, tagline, description, price_paise, cod_advance_paise, compare_at_paise, stock, is_active, category_id, metadata, product_variants(id, label, stock)",
        )
        .order("created_at", { ascending: false }),
      getStorefrontCms(),
    ]);
    if (error) toast.error(error.message);
    const dbRows: Row[] = (data ?? []).map((row) => ({
      ...row,
      metadata: { ...(row.metadata as ProductMetadata), variants: row.product_variants || [] },
    }));
    const dbSlugs = new Set(dbRows.map((r) => r.slug));
    const staticRows: Row[] = PRODUCTS.filter((p) => !dbSlugs.has(p.slug)).map((p) => ({
      id: `static-${p.slug}`,
      slug: p.slug,
      name: p.name,
      tagline: p.tagline || null,
      description: p.description || null,
      price_paise: p.pricePaise,
      cod_advance_paise: p.codAdvancePaise,
      compare_at_paise: p.compareAtPaise || null,
      stock: p.stock,
      is_active: true,
      category_id: null,
      metadata: {
        badge: p.badge || "",
        cost_price_paise: Math.round(p.pricePaise * 0.7),
        gst_rate: 18,
        wholesale_gst_rate: 18,
        packaging_cost_paise: 5000,
        specs: p.specs,
        variants: p.variants || [],
        images: p.images,
        videos: p.videos || [],
        faqs: p.faqs || [],
      },
    }));
    setRows(orderProducts([...dbRows, ...staticRows], cms.product_order));
  }

  useEffect(() => {
    refresh();
    supabase
      .from("categories")
      .select("id, name, slug")
      .then(({ data }) => setCats((data as Category[]) ?? []));
  }, []);

  useEffect(() => {
    if (!currentEditor) return;
    const previousOverflow = document.body.style.overflow;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeEditor();
    };
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [currentEditor, closeEditor]);

  async function toggle(r: Row) {
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      if (!token) throw new Error("Not logged in");

      if (r.id.startsWith("static-")) {
        await updateStatusFn({
          data: {
            token,
            id: r.id,
            is_active: false,
            staticRow: {
              slug: r.slug,
              name: r.name,
              tagline: r.tagline || null,
              description: r.description || null,
              price_paise: r.price_paise,
              compare_at_paise: r.compare_at_paise || null,
              stock: r.stock,
              metadata: r.metadata,
            },
          },
        });
        refresh();
        return;
      }
      await updateStatusFn({
        data: {
          token,
          id: r.id,
          is_active: !r.is_active,
        },
      });
      refresh();
    } catch (error) {
      toast.error(errorMessage(error, "Failed to update product status"));
    }
  }

  async function remove(r: Row) {
    if (!confirm("Delete this product?")) return;
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      if (!token) throw new Error("Not logged in");

      if (r.id.startsWith("static-")) {
        await deleteProdFn({
          data: {
            token,
            id: r.id,
            staticRow: {
              slug: r.slug,
              name: r.name,
              tagline: r.tagline || null,
              description: r.description || null,
              price_paise: r.price_paise,
              compare_at_paise: r.compare_at_paise || null,
              stock: r.stock,
              metadata: r.metadata,
            },
          },
        });
        toast.success("Hidden from active catalog");
        refresh();
        return;
      }
      await deleteProdFn({
        data: {
          token,
          id: r.id,
        },
      });
      toast.success("Deleted");
      refresh();
    } catch (error) {
      toast.error(errorMessage(error, "Failed to delete product"));
    }
  }

  async function moveProduct(index: number, direction: -1 | 1) {
    if (!rows || savingOrder || filtered) return;
    const nextIndex = index + direction;
    if (nextIndex < 0 || nextIndex >= rows.length) return;
    const previousRows = rows;
    const nextRows = moveEntry(rows, index, nextIndex);
    setRows(nextRows);
    setSavingOrder(true);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      if (!token) throw new Error("Not logged in");
      await updateOrderFn({ data: { token, slugs: nextRows.map((row) => row.slug) } });
      toast.success("Storefront product order saved");
    } catch (error) {
      setRows(previousRows);
      toast.error(errorMessage(error, "Failed to save product order"));
    } finally {
      setSavingOrder(false);
    }
  }

  return (
    <div className="space-y-6 md:space-y-8">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h2 className="text-2xl font-bold">Products Catalog</h2>
          <p className="text-xs text-on-surface-variant mt-1">
            Manage pricing, stock, media, and storefront order. Use the arrows to move products.
          </p>
        </div>
        <button
          onClick={() => {
            setShowNew(true);
            setEditingProduct(null);
          }}
          className="w-full bg-primary text-on-primary px-4 py-2 text-[11px] font-bold uppercase tracking-widest hover:opacity-90 shadow-sm sm:w-auto"
        >
          + New Product
        </button>
      </div>

      {showNew && (
        <NewProductForm
          cats={cats}
          onDone={() => {
            setShowNew(false);
            refresh();
          }}
          onCancel={() => setShowNew(false)}
        />
      )}

      {edit && rows && !currentEditor && (
        <p role="alert" className="my-3 text-sm font-semibold">
          Product not found.
        </p>
      )}
      {currentEditor && (
        <div
          className="fixed inset-0 z-[100] bg-black/55 p-0 sm:p-4 md:p-8"
          role="dialog"
          aria-modal="true"
          aria-label={`Edit ${currentEditor.name}`}
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeEditor();
          }}
        >
          <div className="mx-auto flex h-full max-w-5xl flex-col overflow-hidden bg-white shadow-2xl sm:shopify-border">
            <div className="flex shrink-0 items-center justify-between gap-4 border-b border-outline-variant/40 bg-white px-4 py-3 md:px-6">
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase tracking-widest text-on-surface-variant">
                  Editing product
                </p>
                <h3 className="truncate text-base font-bold text-primary">{currentEditor.name}</h3>
              </div>
              <button
                type="button"
                onClick={closeEditor}
                className="flex min-h-10 shrink-0 items-center gap-1 border border-outline-variant/50 px-3 text-[11px] font-bold uppercase tracking-widest hover:bg-surface-container-low"
                aria-label="Close product editor"
              >
                <span className="material-symbols-outlined text-lg">close</span>
                Close
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3 md:p-6">
              <EditProductForm
                key={currentEditor.id}
                prod={currentEditor}
                cats={cats}
                onDone={() => {
                  closeEditor();
                  refresh();
                }}
                onCancel={closeEditor}
              />
            </div>
          </div>
        </div>
      )}

      {rows && (
        <ProductFilters
          filters={filters}
          onChange={setFilters}
          brands={brands}
          categories={cats}
          total={rows.length}
          matching={visibleRows.length}
          filtered={filtered}
        />
      )}

      {!rows ? (
        <p className="text-on-surface-variant animate-pulse">Loading catalog…</p>
      ) : rows.length === 0 ? (
        <p className="text-on-surface-variant bg-white shopify-border p-12 text-center">
          No products in database yet. Click <strong>+ New Product</strong> above to add one.
        </p>
      ) : visibleRows.length === 0 ? (
        <p className="bg-white shopify-border p-8 text-center text-sm text-on-surface-variant">
          No products match these filters. Try another search or clear the filters.
        </p>
      ) : (
        <>
          <div className="space-y-3 md:hidden">
            {visibleRows.map((r) => (
              <div key={r.id} className="bg-white shopify-border p-4 shadow-sm space-y-4">
                <div className="flex gap-3">
                  {r.metadata?.images?.[0] && (
                    <img
                      src={r.metadata.images[0]}
                      alt=""
                      className="h-16 w-16 flex-shrink-0 object-contain shopify-border"
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="font-bold text-primary leading-snug break-words">{r.name}</p>
                    <p className="text-[11px] text-on-surface-variant break-all">{r.slug}</p>
                    <p className="mt-1 text-[10px] font-medium text-on-surface-variant">
                      {r.metadata?.images?.length || 0} images • {r.metadata?.videos?.length || 0}{" "}
                      videos
                    </p>
                    {r.metadata?.badge && (
                      <span className="mt-2 inline-block rounded border border-primary bg-primary/5 px-2 py-0.5 text-[10px] font-bold uppercase tracking-widest text-primary">
                        {r.metadata.badge}
                      </span>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div className="rounded bg-surface-container-low p-3">
                    <p className="text-[10px] font-bold uppercase tracking-widest text-on-surface-variant">
                      Price
                    </p>
                    <p className="font-bold text-primary">
                      {r.price_paise > 0 ? formatINR(r.price_paise) : "Price needed"}
                    </p>
                    {r.compare_at_paise && r.compare_at_paise > r.price_paise && (
                      <p className="text-[11px] text-on-surface-variant line-through">
                        {formatINR(r.compare_at_paise)}
                      </p>
                    )}
                  </div>
                  <div className="rounded bg-amber-50 p-3">
                    <p className="text-[10px] font-bold uppercase tracking-widest text-amber-900">
                      COD Advance
                    </p>
                    <p className="font-bold text-amber-800">
                      {formatINR(advanceForProduct(r))} after confirmation
                    </p>
                  </div>
                  <div className="rounded bg-surface-container-low p-3">
                    <p className="text-[10px] font-bold uppercase tracking-widest text-on-surface-variant">
                      Stock
                    </p>
                    <p className="font-bold text-primary">{r.stock}</p>
                  </div>
                  <div className="rounded bg-surface-container-low p-3">
                    <p className="text-[10px] font-bold uppercase tracking-widest text-on-surface-variant">
                      Variants
                    </p>
                    <p className="truncate font-medium">
                      {r.metadata?.variants
                        ?.map((variant) => `${variant.label}: ${variant.stock ?? "not set"}`)
                        .join(" · ") || "None"}
                    </p>
                  </div>
                </div>

                <div className="flex flex-col gap-2 sm:flex-row">
                  <div className="grid w-full grid-cols-2 gap-2 sm:w-auto">
                    <button
                      type="button"
                      disabled={savingOrder || filtered || rowPositions.get(r.id)! === 0}
                      onClick={() => void moveProduct(rowPositions.get(r.id)!, -1)}
                      className="rounded border border-outline-variant/40 px-3 py-2 text-[10px] font-bold uppercase tracking-widest text-primary disabled:cursor-not-allowed disabled:opacity-30"
                      aria-label={`Move ${r.name} earlier`}
                    >
                      ↑ Earlier
                    </button>
                    <button
                      type="button"
                      disabled={
                        savingOrder || filtered || rowPositions.get(r.id)! === rows.length - 1
                      }
                      onClick={() => void moveProduct(rowPositions.get(r.id)!, 1)}
                      className="rounded border border-outline-variant/40 px-3 py-2 text-[10px] font-bold uppercase tracking-widest text-primary disabled:cursor-not-allowed disabled:opacity-30"
                      aria-label={`Move ${r.name} later`}
                    >
                      ↓ Later
                    </button>
                  </div>
                  <button
                    onClick={() => toggle(r)}
                    className={
                      "w-full rounded px-3 py-2 text-[10px] font-bold uppercase tracking-widest " +
                      (r.is_active
                        ? "bg-primary text-on-primary"
                        : "border border-outline text-on-surface-variant")
                    }
                  >
                    {r.is_active ? "Active" : r.price_paise === 0 ? "Draft" : "Hidden"}
                  </button>
                  <button
                    onClick={() => {
                      setEditingProduct(r);
                      setShowNew(false);
                    }}
                    className="w-full rounded border border-outline-variant/40 px-3 py-2 text-[10px] font-bold uppercase tracking-widest text-primary"
                  >
                    Edit
                  </button>
                  <ProductSources metadata={r.metadata} compact />
                  <button
                    onClick={() => remove(r)}
                    className="w-full rounded border border-rose-200 bg-rose-50 px-3 py-2 text-[10px] font-bold uppercase tracking-widest text-destructive"
                  >
                    Delete
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div className="hidden bg-white shopify-border overflow-x-auto shadow-sm md:block">
            <table className="w-full text-sm">
              <thead className="bg-surface-container-low border-b border-outline-variant/40">
                <tr className="text-left text-[10px] uppercase tracking-widest text-on-surface-variant">
                  <th className="p-4">Product Info</th>
                  <th className="p-4">Tag / Badge</th>
                  <th className="p-4">Price & Discount</th>
                  <th className="p-4">COD Advance</th>
                  <th className="p-4">Stock</th>
                  <th className="p-4">Specs & Variants</th>
                  <th className="p-4">Status</th>
                  <th className="p-4">Store order</th>
                  <th className="p-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline-variant/40">
                {visibleRows.map((r) => (
                  <tr key={r.id} className="hover:bg-surface-container-lowest transition-colors">
                    <td className="p-4">
                      <div className="flex items-center gap-3">
                        {r.metadata?.images?.[0] && (
                          <img
                            src={r.metadata.images[0]}
                            alt=""
                            className="w-10 h-10 object-contain shopify-border flex-shrink-0"
                          />
                        )}
                        <div>
                          <p className="font-bold text-primary">{r.name}</p>
                          <p className="text-[11px] text-on-surface-variant">{r.slug}</p>
                          <p className="text-[10px] text-on-surface-variant">
                            {r.metadata?.images?.length || 0} images •{" "}
                            {r.metadata?.videos?.length || 0} videos
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="p-4">
                      {r.metadata?.badge ? (
                        <span className="text-[10px] font-bold uppercase tracking-widest text-primary border border-primary px-2 py-0.5 rounded inline-block bg-primary/5">
                          {r.metadata.badge}
                        </span>
                      ) : (
                        <span className="text-xs text-on-surface-variant">—</span>
                      )}
                    </td>
                    <td className="p-4">
                      <p className="font-bold text-primary">
                        {r.price_paise > 0 ? formatINR(r.price_paise) : "Price needed"}
                      </p>
                      {r.compare_at_paise && r.compare_at_paise > r.price_paise && (
                        <p className="text-xs text-on-surface-variant line-through">
                          {formatINR(r.compare_at_paise)}
                        </p>
                      )}
                    </td>
                    <td className="p-4">
                      <p className="font-bold text-amber-800">
                        {formatINR(advanceForProduct(r))} after confirmation
                      </p>
                      <p className="text-[10px] text-on-surface-variant">₹0 at checkout</p>
                    </td>
                    <td className="p-4 font-bold">{r.stock}</td>
                    <td className="p-4 text-xs text-on-surface-variant space-y-1">
                      <div>
                        <strong>Specs:</strong> {r.metadata?.specs?.length || 0} configured
                      </div>
                      <div>
                        <strong>Variants:</strong>{" "}
                        {r.metadata?.variants
                          ?.map((variant) => `${variant.label}: ${variant.stock ?? "not set"}`)
                          .join(" · ") || "None"}
                      </div>
                    </td>
                    <td className="p-4">
                      <button
                        onClick={() => toggle(r)}
                        className={
                          "text-[10px] uppercase tracking-widest font-bold px-2.5 py-1 rounded " +
                          (r.is_active
                            ? "bg-primary text-on-primary"
                            : "border border-outline text-on-surface-variant")
                        }
                      >
                        {r.is_active ? "Active" : "Hidden"}
                      </button>
                    </td>
                    <td className="p-4">
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={savingOrder || filtered || rowPositions.get(r.id)! === 0}
                          onClick={() => void moveProduct(rowPositions.get(r.id)!, -1)}
                          className="flex h-8 w-8 items-center justify-center border border-outline-variant/50 font-bold text-primary disabled:cursor-not-allowed disabled:opacity-25"
                          aria-label={`Move ${r.name} earlier`}
                          title="Move earlier"
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          disabled={
                            savingOrder || filtered || rowPositions.get(r.id)! === rows.length - 1
                          }
                          onClick={() => void moveProduct(rowPositions.get(r.id)!, 1)}
                          className="flex h-8 w-8 items-center justify-center border border-outline-variant/50 font-bold text-primary disabled:cursor-not-allowed disabled:opacity-25"
                          aria-label={`Move ${r.name} later`}
                          title="Move later"
                        >
                          ↓
                        </button>
                        <span className="ml-1 text-[10px] font-bold text-on-surface-variant">
                          {rowPositions.get(r.id)! + 1}
                        </span>
                      </div>
                    </td>
                    <td className="p-4 text-right">
                      <button
                        onClick={() => {
                          setEditingProduct(r);
                          setShowNew(false);
                        }}
                        className="text-primary text-[11px] uppercase tracking-widest font-bold hover:underline mr-4"
                      >
                        Edit
                      </button>
                      <ProductSources metadata={r.metadata} compact />
                      <button
                        onClick={() => remove(r)}
                        className="text-destructive text-[11px] uppercase tracking-widest font-bold hover:underline"
                      >
                        Delete
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

function ProductConditionFields({ metadata }: { metadata?: ProductMetadata }) {
  const [condition, setCondition] = useState(displayProductCondition(metadata?.condition));
  return (
    <div className="grid gap-4 bg-white p-4 shopify-border md:grid-cols-2 md:p-6">
      <label className="space-y-1 text-xs font-bold text-primary">
        <span className="block">Device condition</span>
        <select
          name="condition"
          value={condition ?? ""}
          onChange={(event) => setCondition(displayProductCondition(event.target.value))}
          className="w-full border border-outline-variant/40 px-3 py-2 text-sm font-normal"
        >
          <option value="" disabled>
            Select a condition
          </option>
          {PRODUCT_CONDITIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
      <label className="space-y-1 text-xs font-bold text-primary">
        <span className="block">Cosmetic condition grade</span>
        <select
          name="condition_grade"
          defaultValue={metadata?.condition_grade || ""}
          disabled={condition === "new" || !condition}
          className="w-full border border-outline-variant/40 px-3 py-2 text-sm font-normal disabled:bg-gray-100"
        >
          <option value="">No grade assigned</option>
          {CONDITION_GRADES.map((grade) => (
            <option key={grade} value={grade}>
              Grade {grade}
            </option>
          ))}
        </select>
      </label>
      <p className="text-xs text-on-surface-variant md:col-span-2">
        Grades describe cosmetic condition. Add the unit's actual wear, functionality and included
        accessories to its description and FAQs.
      </p>
    </div>
  );
}

function NewProductForm({
  cats,
  onDone,
  onCancel,
}: {
  cats: Category[];
  onDone: () => void;
  onCancel: () => void;
}) {
  const createProdFn = useServerFn(createProduct);
  const [busy, setBusy] = useState(false);
  const [specs, setSpecs] = useState<{ label: string; value: string }[]>([]);
  const [variants, setVariants] = useState<StockVariant[]>([]);
  const [images, setImages] = useState<string[]>([]);
  const [videos, setVideos] = useState<ProductVideo[]>([]);
  const [faqs, setFaqs] = useState<{ question: string; answer: string }[]>([]);
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter);
        const publish = fd.get("visibility") !== "hidden";
        setBusy(true);
        const priceRupees = Number(fd.get("price"));
        const compareRupees = Number(fd.get("compare_at") || 0);
        const costRupees = Number(fd.get("cost_price") || priceRupees * 0.7);
        const gstRate = Number(fd.get("gst_rate") || 18);
        const wholesaleGstRate = Number(fd.get("wholesale_gst_rate") || 18);
        const packagingRupees = Number(fd.get("packaging_cost") || 50);

        const metadata = {
          condition: productCondition(fd.get("condition")),
          condition_grade: String(fd.get("condition_grade") ?? "").trim(),
          brand: String(fd.get("brand") ?? "").trim(),
          badge: String(fd.get("badge") ?? ""),
          cost_price_paise: Math.round(costRupees * 100),
          cod_advance_override_paise: readAdvanceOverride(fd),
          gst_rate: gstRate,
          wholesale_gst_rate: wholesaleGstRate,
          packaging_cost_paise: Math.round(packagingRupees * 100),
          delivery_estimate: String(fd.get("delivery_estimate") ?? "").trim(),
          specs: specs.filter((s) => s.label && s.value),
          variants: variants.filter((v) => v.label),
          images: [...new Set(images.map((url) => url.trim()).filter(Boolean))],
          videos: videos.filter((video) => video.url.trim() !== ""),
          faqs: faqs.filter((f) => f.question && f.answer),
        };

        try {
          const { data: sessionData } = await supabase.auth.getSession();
          const token = sessionData.session?.access_token;
          if (!token) throw new Error("Not logged in");

          await createProdFn({
            data: {
              token,
              slug: String(fd.get("slug")),
              name: String(fd.get("name")),
              tagline: String(fd.get("tagline") ?? ""),
              description: String(fd.get("description") ?? ""),
              price_paise: Math.round(priceRupees * 100),
              compare_at_paise: compareRupees > 0 ? Math.round(compareRupees * 100) : null,
              stock: Number(fd.get("stock") ?? 0),
              category_id: (fd.get("category") as string) || null,
              is_active: publish,
              metadata: metadata,
            },
          });

          setBusy(false);
          toast.success(publish ? "Product published." : "Product saved as hidden.");
          onDone();
        } catch (error) {
          setBusy(false);
          toast.error(`Database Error: ${errorMessage(error, "Creation failed")}`);
        }
      }}
      className="bg-surface-container-low shopify-border p-4 md:p-8 space-y-6 md:space-y-8"
    >
      <div>
        <h3 className="text-lg font-bold text-primary">Add New Premium Product</h3>
        <p className="text-xs text-on-surface-variant">
          Fill in the complete details including discount pricing, tags, specifications, FAQs, and
          variants.
        </p>
      </div>

      {/* Basic Info */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 bg-white p-4 md:p-6 shopify-border">
        <div className="md:col-span-2">
          <h4 className="text-xs font-bold uppercase tracking-widest text-primary mb-2">
            1. Basic Information
          </h4>
        </div>
        <div>
          <label className="block text-[11px] font-bold uppercase tracking-widest text-on-surface-variant mb-1">
            Product Name *
          </label>
          <input
            name="name"
            required
            placeholder="e.g. Qin F22 Pro"
            className="w-full border border-outline-variant/40 px-3 py-2 text-sm focus:border-primary"
          />
        </div>
        <div>
          <label className="block text-[11px] font-bold uppercase tracking-widest text-on-surface-variant mb-1">
            Unique Slug *
          </label>
          <input
            name="slug"
            required
            pattern="[a-z0-9-]+"
            placeholder="e.g. qin-f22-pro"
            className="w-full border border-outline-variant/40 px-3 py-2 text-sm focus:border-primary"
          />
        </div>
        <div>
          <label className="block text-[11px] font-bold uppercase tracking-widest text-on-surface-variant mb-1">
            Brand *
          </label>
          <input
            name="brand"
            required
            placeholder="e.g. Nokia, Apple, BlackBerry"
            className="w-full border border-outline-variant/40 px-3 py-2 text-sm focus:border-primary"
          />
        </div>
        <div className="md:col-span-2">
          <label className="block text-[11px] font-bold uppercase tracking-widest text-on-surface-variant mb-1">
            Tagline
          </label>
          <input
            name="tagline"
            placeholder="e.g. Tactile QWERTY • Android 12 • LTE"
            className="w-full border border-outline-variant/40 px-3 py-2 text-sm focus:border-primary"
          />
        </div>
        <div className="md:col-span-2">
          <label className="block text-[11px] font-bold uppercase tracking-widest text-on-surface-variant mb-1">
            Full Description
          </label>
          <textarea
            name="description"
            placeholder="Enter product overview and engineering features..."
            rows={3}
            className="w-full border border-outline-variant/40 px-3 py-2 text-sm focus:border-primary"
          />
        </div>
        <div>
          <label className="block text-[11px] font-bold uppercase tracking-widest text-on-surface-variant mb-1">
            Category
          </label>
          <select
            name="category"
            className="w-full border border-outline-variant/40 px-3 py-2 text-sm focus:border-primary"
          >
            <option value="">— Select Category —</option>
            {cats.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-[11px] font-bold uppercase tracking-widest text-on-surface-variant mb-1">
            Flagship Badge / Tag
          </label>
          <select
            name="badge"
            className="w-full border border-outline-variant/40 px-3 py-2 text-sm focus:border-primary"
          >
            <option value="Flagship">Flagship</option>
            <option value="Viral">Viral</option>
            <option value="Editor's Choice">Editor's Choice</option>
            <option value="Best Seller">Best Seller</option>
            <option value="New Arrival">New Arrival</option>
            <option value="">None</option>
          </select>
        </div>
      </div>

      <ProductConditionFields />
      {/* Pricing & Stock & Advanced Financials */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 bg-white p-4 md:p-6 shopify-border">
        <div className="md:col-span-3">
          <h4 className="text-xs font-bold uppercase tracking-widest text-primary mb-1">
            2. Pricing, Inventory & Financial Analytics Setup
          </h4>
          <p className="text-[11px] text-on-surface-variant mb-2">
            Configure buying costs, GST rates and packaging. Phone advances are arranged after
            confirmation. Actual courier cost is captured from Shiprocket when you assign delivery.
          </p>
        </div>
        <div>
          <label className="block text-[11px] font-bold uppercase tracking-widest text-on-surface-variant mb-1">
            Selling Price (₹) *
          </label>
          <input
            name="price"
            required
            type="number"
            step="0.01"
            placeholder="e.g. 18999"
            className="w-full border border-outline-variant/40 px-3 py-2 text-sm focus:border-primary"
          />
        </div>
        <div>
          <label className="block text-[11px] font-bold uppercase tracking-widest text-on-surface-variant mb-1">
            Original Compare-At Price (₹)
          </label>
          <input
            name="compare_at"
            type="number"
            step="0.01"
            placeholder="e.g. 21999 (Shows discount)"
            className="w-full border border-outline-variant/40 px-3 py-2 text-sm focus:border-primary"
          />
        </div>
        <div>
          <label className="block text-[11px] font-bold uppercase tracking-widest text-on-surface-variant mb-1">
            Stock (products without colours only)
          </label>
          <input
            name="stock"
            disabled={variants.some((variant) => variant.label.trim())}
            min={0}
            step={1}
            type="number"
            defaultValue={10}
            placeholder="e.g. 14"
            className="w-full border border-outline-variant/40 px-3 py-2 text-sm focus:border-primary"
          />
        </div>
        <div>
          <label className="block text-[11px] font-bold uppercase tracking-widest text-on-surface-variant mb-1">
            Cost Price Bought For (₹)
          </label>
          <input
            name="cost_price"
            type="number"
            step="0.01"
            placeholder="e.g. 12000 (Wholesale cost)"
            className="w-full border border-outline-variant/40 px-3 py-2 text-sm focus:border-primary"
          />
        </div>
        <div>
          <label className="block text-[11px] font-bold uppercase tracking-widest text-on-surface-variant mb-1">
            Selling GST Rate (%)
          </label>
          <input
            name="gst_rate"
            type="number"
            defaultValue={18}
            placeholder="e.g. 18"
            className="w-full border border-outline-variant/40 px-3 py-2 text-sm focus:border-primary"
          />
        </div>
        <div>
          <label className="block text-[11px] font-bold uppercase tracking-widest text-on-surface-variant mb-1">
            Wholesale GST Paid (%)
          </label>
          <input
            name="wholesale_gst_rate"
            type="number"
            defaultValue={18}
            placeholder="e.g. 18"
            className="w-full border border-outline-variant/40 px-3 py-2 text-sm focus:border-primary"
          />
        </div>
        <div className="grid grid-cols-1 gap-3 md:col-span-3 md:grid-cols-3">
          <AdvanceOverrideField />
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-widest text-on-surface-variant mb-1">
              Packaging (₹)
            </label>
            <input
              name="packaging_cost"
              type="number"
              defaultValue={50}
              placeholder="50"
              className="w-full border border-outline-variant/40 px-3 py-2 text-sm focus:border-primary"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-widest text-on-surface-variant mb-1">
              Estimated Delivery Timeline
            </label>
            <input
              name="delivery_estimate"
              maxLength={80}
              placeholder="e.g. 3–4 weeks"
              className="w-full border border-outline-variant/40 px-3 py-2 text-sm focus:border-primary"
            />
            <p className="mt-1 text-[10px] text-on-surface-variant">
              Optional. Shown on the product and checkout pages before the customer orders.
            </p>
          </div>
        </div>
      </div>

      <ProductMediaEditor
        images={images}
        setImages={setImages}
        videos={videos}
        setVideos={setVideos}
      />

      {/* Precision Specifications Builder */}
      <div className="bg-white p-4 md:p-6 shopify-border space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h4 className="text-xs font-bold uppercase tracking-widest text-primary">
            4. Precision Specifications
          </h4>
          <button
            type="button"
            onClick={() => setSpecs([...specs, { label: "", value: "" }])}
            className="text-xs text-primary font-bold hover:underline"
          >
            + Add Spec
          </button>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {specs.map((spec, idx) => (
            <div
              key={idx}
              className="flex items-center gap-2 bg-surface-container-lowest p-2 border border-outline-variant/40 rounded"
            >
              <input
                value={spec.label}
                onChange={(e) => {
                  const copy = [...specs];
                  copy[idx].label = e.target.value;
                  setSpecs(copy);
                }}
                placeholder="Label (e.g. Display)"
                className="w-1/3 border border-outline-variant/40 px-2 py-1 text-xs font-bold focus:border-primary"
              />
              <input
                value={spec.value}
                onChange={(e) => {
                  const copy = [...specs];
                  copy[idx].value = e.target.value;
                  setSpecs(copy);
                }}
                placeholder="Value (e.g. 3.54'' IPS)"
                className="w-2/3 border border-outline-variant/40 px-2 py-1 text-xs focus:border-primary"
              />
              <button
                type="button"
                onClick={() => setSpecs(specs.filter((_, i) => i !== idx))}
                className="text-destructive font-bold px-1 hover:bg-red-50"
              >
                ✕
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* Product Variants Builder */}
      <div data-colour-stock className="bg-white p-4 md:p-6 shopify-border space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h4 className="text-xs font-bold uppercase tracking-widest text-primary">
            5. Colours & Stock
          </h4>
          <button
            type="button"
            onClick={() =>
              setVariants([...variants, { id: `var-${Date.now()}`, label: "", stock: 0 }])
            }
            className="text-xs text-primary font-bold hover:underline"
          >
            + Add Variant
          </button>
        </div>
        <div className="flex flex-wrap gap-3">
          {variants.map((v, idx) => (
            <div
              key={v.id}
              className="flex w-full flex-wrap items-center gap-2 bg-surface-container-lowest p-3 border border-outline-variant/40 rounded sm:w-auto"
            >
              <input
                value={v.label}
                onChange={(e) => {
                  const copy = [...variants];
                  copy[idx].label = e.target.value;
                  setVariants(copy);
                }}
                placeholder="Colour (e.g. Black)"
                aria-label="Colour name"
                required
                className="min-w-0 flex-1 border border-outline-variant/40 px-2 py-2 text-xs focus:border-primary"
              />
              <label className="text-xs">
                Pieces
                <input
                  type="number"
                  min={0}
                  step={1}
                  required
                  aria-label={`${v.label || "Colour"} stock`}
                  value={v.stock ?? ""}
                  onChange={(e) =>
                    setVariants(
                      variants.map((entry, i) =>
                        i === idx
                          ? {
                              ...entry,
                              stock: e.target.value === "" ? undefined : Number(e.target.value),
                            }
                          : entry,
                      ),
                    )
                  }
                  className="ml-2 w-20 border border-outline-variant px-2 py-1"
                />
              </label>
              <button
                type="button"
                onClick={() => setVariants(variants.filter((_, i) => i !== idx))}
                className="text-destructive font-bold px-1 hover:bg-red-50"
              >
                ✕
              </button>
            </div>
          ))}
        </div>
        <p className="text-xs text-on-surface-variant">
          Set the actual pieces for each colour. 0 keeps the colour visible but prevents orders.
          Total: <strong>{variants.reduce((sum, v) => sum + (v.stock || 0), 0)} pieces</strong>. The
          product total is calculated automatically.
        </p>
      </div>

      {/* Product FAQs Builder */}
      <div className="bg-white p-4 md:p-6 shopify-border space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h4 className="text-xs font-bold uppercase tracking-widest text-primary">
            6. Product Specific FAQs
          </h4>
          <button
            type="button"
            onClick={() => setFaqs([...faqs, { question: "", answer: "" }])}
            className="text-xs text-primary font-bold hover:underline"
          >
            + Add FAQ
          </button>
        </div>
        <div className="space-y-4">
          {faqs.map((faq, idx) => (
            <div
              key={idx}
              className="p-4 bg-surface-container-lowest border border-outline-variant/40 space-y-2 rounded relative"
            >
              <div className="flex justify-between items-center">
                <span className="text-xs font-bold text-primary uppercase tracking-widest">
                  FAQ #{idx + 1}
                </span>
                <button
                  type="button"
                  onClick={() => setFaqs(faqs.filter((_, i) => i !== idx))}
                  className="text-destructive font-bold text-xs hover:underline"
                >
                  Remove
                </button>
              </div>
              <input
                value={faq.question}
                onChange={(e) => {
                  const copy = [...faqs];
                  copy[idx].question = e.target.value;
                  setFaqs(copy);
                }}
                placeholder="Question (e.g. Is this device fully unlocked?)"
                className="w-full border border-outline-variant/40 px-3 py-1.5 text-xs font-bold focus:border-primary bg-white"
              />
              <textarea
                rows={2}
                value={faq.answer}
                onChange={(e) => {
                  const copy = [...faqs];
                  copy[idx].answer = e.target.value;
                  setFaqs(copy);
                }}
                placeholder="Answer..."
                className="w-full border border-outline-variant/40 px-3 py-1.5 text-xs focus:border-primary bg-white"
              />
            </div>
          ))}
        </div>
      </div>

      {/* Action Buttons */}
      <div className="flex flex-col gap-3 pt-4 sm:flex-row">
        <button
          disabled={busy}
          className="bg-primary text-on-primary px-8 py-3 text-xs font-bold uppercase tracking-widest disabled:opacity-50 shadow-sm hover:opacity-90 transition-opacity"
        >
          {busy ? "Saving…" : "Save and publish"}
        </button>
        <button
          type="submit"
          name="visibility"
          value="hidden"
          disabled={busy}
          className="border border-outline px-8 py-3 text-xs font-bold uppercase tracking-widest disabled:opacity-50"
        >
          Save as hidden
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="border border-outline px-8 py-3 text-xs font-bold uppercase tracking-widest hover:bg-surface-container transition-colors"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

function EditProductForm({
  prod,
  cats,
  onDone,
  onCancel,
}: {
  prod: Row;
  cats: Category[];
  onDone: () => void;
  onCancel: () => void;
}) {
  const updateProdFn = useServerFn(updateProduct);
  const [busy, setBusy] = useState(false);
  const [sellingPrice, setSellingPrice] = useState(String(prod.price_paise / 100));
  const initialSupplierPrice =
    prod.metadata?.supplier_price_paise ?? prod.metadata?.supplier_import?.source_price_paise;
  const [supplierPrice, setSupplierPrice] = useState(
    initialSupplierPrice ? String(initialSupplierPrice / 100) : "",
  );
  const supplierPaise = Math.round(Number(supplierPrice) * 100);
  const suggestedPrice = supplierRetailPrice(supplierPaise, 10);
  const [specs, setSpecs] = useState<{ label: string; value: string }[]>(() => {
    const existing = prod.metadata?.specs || [];
    const disclosures =
      prod.metadata?.supplier_import?.source === "unigadgetz"
        ? ["Country of origin", "Importer name", "Importer address"]
        : [];
    return [
      ...existing,
      ...disclosures
        .filter((label) => !existing.some((spec) => spec.label === label))
        .map((label) => ({ label, value: "" })),
    ];
  });
  const [variants, setVariants] = useState<StockVariant[]>(
    (prod.metadata?.variants || []).map((variant) => ({
      ...variant,
      stock:
        (prod.metadata?.variants || []).reduce((sum, entry) => sum + (entry.stock || 0), 0) ===
        prod.stock
          ? variant.stock
          : undefined,
    })),
  );
  const [images, setImages] = useState<string[]>(prod.metadata?.images || []);
  const [videos, setVideos] = useState<ProductVideo[]>(prod.metadata?.videos || []);
  const [faqs, setFaqs] = useState<{ question: string; answer: string }[]>(
    prod.metadata?.faqs || [],
  );
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        setBusy(true);
        const priceRupees = Number(fd.get("price"));
        const compareRupees = Number(fd.get("compare_at") || 0);
        const costRupees = Number(fd.get("cost_price") || priceRupees * 0.7);
        const gstRate = Number(fd.get("gst_rate") || 18);
        const wholesaleGstRate = Number(fd.get("wholesale_gst_rate") || 18);
        const packagingRupees = Number(fd.get("packaging_cost") || 50);
        const { shipping_cost_paise: removedManualShippingCost, ...productMetadata } =
          prod.metadata || {};
        void removedManualShippingCost;

        const metadata = {
          ...productMetadata,
          supplier_price_paise: suggestedPrice > 0 ? supplierPaise : undefined,
          cod_advance_override_paise: readAdvanceOverride(fd),
          condition:
            displayProductCondition(prod.metadata.condition) === fd.get("condition")
              ? prod.metadata.condition
              : productCondition(fd.get("condition")),
          condition_grade: String(fd.get("condition_grade") ?? "").trim(),
          brand: String(fd.get("brand") ?? "").trim(),
          badge: String(fd.get("badge") ?? ""),
          cost_price_paise: Math.round(costRupees * 100),
          gst_rate: gstRate,
          wholesale_gst_rate: wholesaleGstRate,
          packaging_cost_paise: Math.round(packagingRupees * 100),
          delivery_estimate: String(fd.get("delivery_estimate") ?? "").trim(),
          specs: specs.filter((s) => s.label && s.value),
          variants: variants.filter((v) => v.label),
          images: [...new Set(images.map((url) => url.trim()).filter(Boolean))],
          videos: videos.filter((video) => video.url.trim() !== ""),
          faqs: faqs.filter((f) => f.question && f.answer),
        };

        try {
          const { data: sessionData } = await supabase.auth.getSession();
          const token = sessionData.session?.access_token;
          if (!token) throw new Error("Not logged in");

          await updateProdFn({
            data: {
              token,
              id: prod.id,
              slug: String(fd.get("slug")),
              name: String(fd.get("name")),
              tagline: String(fd.get("tagline") ?? ""),
              description: String(fd.get("description") ?? ""),
              price_paise: Math.round(priceRupees * 100),
              compare_at_paise: compareRupees > 0 ? Math.round(compareRupees * 100) : null,
              stock: Number(fd.get("stock") ?? 0),
              category_id: (fd.get("category") as string) || null,
              is_active: prod.is_active,
              metadata: metadata,
            },
          });

          setBusy(false);
          toast.success("Product successfully updated!");
          onDone();
        } catch (error) {
          setBusy(false);
          toast.error(`Database Error: ${errorMessage(error, "Update failed")}`);
        }
      }}
      className="bg-surface-container-low shopify-border p-4 md:p-8 space-y-6 md:space-y-8"
    >
      <div>
        <h3 className="text-lg font-bold text-primary">Edit Product: {prod.name}</h3>
        {variants.some((entry) => entry.stock === undefined) && (
          <p
            role="alert"
            className="mt-3 border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950"
          >
            Review colour stock: the old combined total does not match the colour counts. Enter the
            actual pieces for every colour before saving; we have not guessed your stock split.
          </p>
        )}
        <div className="my-3 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={(event) =>
              event.currentTarget
                .closest("form")
                ?.querySelector("[data-colour-stock]")
                ?.scrollIntoView({ behavior: "smooth", block: "start" })
            }
            className="border border-outline px-4 py-2 text-xs font-bold"
          >
            Edit colour stock ↓
          </button>
          <button
            disabled={busy}
            className="bg-primary px-4 py-2 text-xs font-bold text-on-primary disabled:opacity-50"
          >
            {busy ? "Saving…" : "Save changes"}
          </button>
        </div>
        <p className="text-xs text-on-surface-variant">
          Update pricing, wholesale cost, GST rates, specs, FAQs, and image galleries.
        </p>
      </div>

      {/* Basic Info */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 bg-white p-4 md:p-6 shopify-border">
        <div className="md:col-span-2">
          <h4 className="text-xs font-bold uppercase tracking-widest text-primary mb-2">
            1. Basic Information
          </h4>
        </div>
        <div>
          <label className="block text-[11px] font-bold uppercase tracking-widest text-on-surface-variant mb-1">
            Product Name *
          </label>
          <input
            name="name"
            defaultValue={prod.name}
            required
            placeholder="e.g. Qin F22 Pro"
            className="w-full border border-outline-variant/40 px-3 py-2 text-sm focus:border-primary"
          />
        </div>
        <div>
          <label className="block text-[11px] font-bold uppercase tracking-widest text-on-surface-variant mb-1">
            Unique Slug *
          </label>
          <input
            name="slug"
            defaultValue={prod.slug}
            required
            pattern="[a-z0-9-]+"
            placeholder="e.g. qin-f22-pro"
            className="w-full border border-outline-variant/40 px-3 py-2 text-sm focus:border-primary"
          />
        </div>
        <div>
          <label className="block text-[11px] font-bold uppercase tracking-widest text-on-surface-variant mb-1">
            Brand *
          </label>
          <input
            name="brand"
            defaultValue={String(prod.metadata?.brand || inferProductBrand(prod.name))}
            required
            placeholder="e.g. Nokia, Apple, BlackBerry"
            className="w-full border border-outline-variant/40 px-3 py-2 text-sm focus:border-primary"
          />
        </div>
        <div className="md:col-span-2">
          <label className="block text-[11px] font-bold uppercase tracking-widest text-on-surface-variant mb-1">
            Tagline
          </label>
          <input
            name="tagline"
            defaultValue={prod.tagline || ""}
            placeholder="e.g. Tactile QWERTY • Android 12 • LTE"
            className="w-full border border-outline-variant/40 px-3 py-2 text-sm focus:border-primary"
          />
        </div>
        <div className="md:col-span-2">
          <label className="block text-[11px] font-bold uppercase tracking-widest text-on-surface-variant mb-1">
            Full Description
          </label>
          <textarea
            name="description"
            defaultValue={prod.description || ""}
            placeholder="Enter product overview and engineering features..."
            rows={3}
            className="w-full border border-outline-variant/40 px-3 py-2 text-sm focus:border-primary"
          />
        </div>
        <div>
          <label className="block text-[11px] font-bold uppercase tracking-widest text-on-surface-variant mb-1">
            Category
          </label>
          <select
            name="category"
            defaultValue={prod.category_id || ""}
            className="w-full border border-outline-variant/40 px-3 py-2 text-sm focus:border-primary"
          >
            <option value="">— Select Category —</option>
            {cats.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-[11px] font-bold uppercase tracking-widest text-on-surface-variant mb-1">
            Flagship Badge / Tag
          </label>
          <select
            name="badge"
            defaultValue={prod.metadata?.badge || ""}
            className="w-full border border-outline-variant/40 px-3 py-2 text-sm focus:border-primary"
          >
            <option value="Flagship">Flagship</option>
            <option value="Viral">Viral</option>
            <option value="Editor's Choice">Editor's Choice</option>
            <option value="Best Seller">Best Seller</option>
            <option value="New Arrival">New Arrival</option>
            <option value="">None</option>
          </select>
        </div>
      </div>

      <ProductConditionFields metadata={prod.metadata} />
      <ProductSources metadata={prod.metadata} />
      {prod.metadata.supplier_import?.source === "unigadgetz" && !prod.is_active && (
        <p className="rounded bg-amber-50 p-3 text-sm text-amber-950">
          Confirm supplier stock and enter the quantity, country of origin, importer name and
          importer address before publishing.
        </p>
      )}
      {/* Pricing & Stock & Advanced Financials */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 bg-white p-4 md:p-6 shopify-border">
        <div className="md:col-span-3">
          <h4 className="text-xs font-bold uppercase tracking-widest text-primary mb-1">
            2. Pricing, Inventory & Financial Analytics Setup
          </h4>
          <p className="text-[11px] text-on-surface-variant mb-2">
            Configure buying costs, GST rates and packaging. Phone advances are arranged after
            confirmation. Actual courier cost is captured from Shiprocket when you assign delivery.
          </p>
        </div>
        <div>
          <label className="block text-[11px] font-bold uppercase tracking-widest text-on-surface-variant mb-1">
            Selling Price (₹) *
          </label>
          <input
            name="price"
            value={sellingPrice}
            onChange={(event) => setSellingPrice(event.target.value)}
            required
            type="number"
            step="0.01"
            placeholder="e.g. 18999"
            className="w-full border border-outline-variant/40 px-3 py-2 text-sm focus:border-primary"
          />
        </div>
        <div className="md:col-span-3 rounded border border-outline-variant/40 p-3">
          <label htmlFor="supplier-price" className="block text-xs font-bold">
            Supplier selling price (₹)
          </label>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <input
              id="supplier-price"
              type="number"
              min="0.01"
              step="0.01"
              value={supplierPrice}
              onChange={(event) => setSupplierPrice(event.target.value)}
              className="min-w-0 flex-1 border border-outline-variant/40 px-3 py-2 text-sm"
            />
            <button
              type="button"
              disabled={!suggestedPrice}
              onClick={() => setSellingPrice(String(suggestedPrice / 100))}
              className="rounded bg-primary px-3 py-2 text-xs font-bold text-on-primary disabled:opacity-40"
            >
              Use supplier price + 10%
            </button>
          </div>
          {suggestedPrice > 0 && (
            <p className="mt-2 text-xs text-on-surface-variant">
              {formatINR(suggestedPrice)} after rounding up to a ₹499 or ₹999 ending.
            </p>
          )}
        </div>
        <div>
          <label className="block text-[11px] font-bold uppercase tracking-widest text-on-surface-variant mb-1">
            Original Compare-At Price (₹)
          </label>
          <input
            name="compare_at"
            defaultValue={prod.compare_at_paise ? prod.compare_at_paise / 100 : ""}
            type="number"
            step="0.01"
            placeholder="e.g. 21999 (Shows discount)"
            className="w-full border border-outline-variant/40 px-3 py-2 text-sm focus:border-primary"
          />
        </div>
        <div>
          <label className="block text-[11px] font-bold uppercase tracking-widest text-on-surface-variant mb-1">
            Stock (products without colours only)
          </label>
          <input
            name="stock"
            disabled={variants.some((variant) => variant.label.trim())}
            min={0}
            step={1}
            defaultValue={prod.stock}
            type="number"
            placeholder="e.g. 14"
            className="w-full border border-outline-variant/40 px-3 py-2 text-sm focus:border-primary"
          />
        </div>
        <div>
          <label className="block text-[11px] font-bold uppercase tracking-widest text-on-surface-variant mb-1">
            Cost Price Bought For (₹)
          </label>
          <input
            name="cost_price"
            defaultValue={
              prod.metadata?.cost_price_paise !== undefined
                ? prod.metadata.cost_price_paise / 100
                : Math.round((prod.price_paise / 100) * 0.7)
            }
            type="number"
            step="0.01"
            placeholder="e.g. 12000 (Wholesale cost)"
            className="w-full border border-outline-variant/40 px-3 py-2 text-sm focus:border-primary"
          />
        </div>
        <div>
          <label className="block text-[11px] font-bold uppercase tracking-widest text-on-surface-variant mb-1">
            Selling GST Rate (%)
          </label>
          <input
            name="gst_rate"
            defaultValue={prod.metadata?.gst_rate !== undefined ? prod.metadata.gst_rate : 18}
            type="number"
            placeholder="e.g. 18"
            className="w-full border border-outline-variant/40 px-3 py-2 text-sm focus:border-primary"
          />
        </div>
        <div>
          <label className="block text-[11px] font-bold uppercase tracking-widest text-on-surface-variant mb-1">
            Wholesale GST Paid (%)
          </label>
          <input
            name="wholesale_gst_rate"
            defaultValue={
              prod.metadata?.wholesale_gst_rate !== undefined
                ? prod.metadata.wholesale_gst_rate
                : 18
            }
            type="number"
            placeholder="e.g. 18"
            className="w-full border border-outline-variant/40 px-3 py-2 text-sm focus:border-primary"
          />
        </div>
        <div className="grid grid-cols-1 gap-3 md:col-span-3 md:grid-cols-3">
          <AdvanceOverrideField
            amount={codAdvanceOverride(prod.metadata.cod_advance_override_paise)}
          />
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-widest text-on-surface-variant mb-1">
              Packaging (₹)
            </label>
            <input
              name="packaging_cost"
              defaultValue={
                prod.metadata?.packaging_cost_paise !== undefined
                  ? prod.metadata.packaging_cost_paise / 100
                  : 50
              }
              type="number"
              placeholder="50"
              className="w-full border border-outline-variant/40 px-3 py-2 text-sm focus:border-primary"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-widest text-on-surface-variant mb-1">
              Estimated Delivery Timeline
            </label>
            <input
              name="delivery_estimate"
              defaultValue={String(prod.metadata?.delivery_estimate || "")}
              maxLength={80}
              placeholder="e.g. 3–4 weeks"
              className="w-full border border-outline-variant/40 px-3 py-2 text-sm focus:border-primary"
            />
            <p className="mt-1 text-[10px] text-on-surface-variant">
              Optional. Shown on the product and checkout pages before the customer orders.
            </p>
          </div>
        </div>
      </div>

      <ProductMediaEditor
        images={images}
        setImages={setImages}
        videos={videos}
        setVideos={setVideos}
      />

      {/* Precision Specifications Builder */}
      <div className="bg-white p-4 md:p-6 shopify-border space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h4 className="text-xs font-bold uppercase tracking-widest text-primary">
            4. Precision Specifications
          </h4>
          <button
            type="button"
            onClick={() => setSpecs([...specs, { label: "", value: "" }])}
            className="text-xs text-primary font-bold hover:underline"
          >
            + Add Spec
          </button>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {specs.map((spec, idx) => (
            <div
              key={idx}
              className="flex items-center gap-2 bg-surface-container-lowest p-2 border border-outline-variant/40 rounded"
            >
              <input
                value={spec.label}
                onChange={(e) => {
                  const copy = [...specs];
                  copy[idx].label = e.target.value;
                  setSpecs(copy);
                }}
                placeholder="Label (e.g. Display)"
                className="w-1/3 border border-outline-variant/40 px-2 py-1 text-xs font-bold focus:border-primary"
              />
              <input
                value={spec.value}
                onChange={(e) => {
                  const copy = [...specs];
                  copy[idx].value = e.target.value;
                  setSpecs(copy);
                }}
                placeholder="Value (e.g. 3.54'' IPS)"
                className="w-2/3 border border-outline-variant/40 px-2 py-1 text-xs focus:border-primary"
              />
              <button
                type="button"
                onClick={() => setSpecs(specs.filter((_, i) => i !== idx))}
                className="text-destructive font-bold px-1 hover:bg-red-50"
              >
                ✕
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* Product Variants Builder */}
      <div data-colour-stock className="bg-white p-4 md:p-6 shopify-border space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h4 className="text-xs font-bold uppercase tracking-widest text-primary">
            5. Colours & Stock
          </h4>
          <button
            type="button"
            onClick={() =>
              setVariants([...variants, { id: `var-${Date.now()}`, label: "", stock: 0 }])
            }
            className="text-xs text-primary font-bold hover:underline"
          >
            + Add Variant
          </button>
        </div>
        <div className="flex flex-wrap gap-3">
          {variants.map((v, idx) => (
            <div
              key={v.id || idx}
              className="flex w-full flex-wrap items-center gap-2 bg-surface-container-lowest p-3 border border-outline-variant/40 rounded sm:w-auto"
            >
              <input
                value={v.label}
                onChange={(e) => {
                  const copy = [...variants];
                  copy[idx].label = e.target.value;
                  setVariants(copy);
                }}
                placeholder="Colour (e.g. Black)"
                aria-label="Colour name"
                required
                className="min-w-0 flex-1 border border-outline-variant/40 px-2 py-2 text-xs focus:border-primary"
              />
              <label className="text-xs">
                Pieces
                <input
                  type="number"
                  min={0}
                  step={1}
                  required
                  aria-label={`${v.label || "Colour"} stock`}
                  value={v.stock ?? ""}
                  onChange={(e) =>
                    setVariants(
                      variants.map((entry, i) =>
                        i === idx
                          ? {
                              ...entry,
                              stock: e.target.value === "" ? undefined : Number(e.target.value),
                            }
                          : entry,
                      ),
                    )
                  }
                  className="ml-2 w-20 border border-outline-variant px-2 py-1"
                />
              </label>
              <button
                type="button"
                onClick={() => setVariants(variants.filter((_, i) => i !== idx))}
                className="text-destructive font-bold px-1 hover:bg-red-50"
              >
                ✕
              </button>
            </div>
          ))}
        </div>
        <p className="text-xs text-on-surface-variant">
          Check the actual pieces for each colour before saving; previous quantities may have been
          copied from the product total. 0 prevents orders for that colour. Total:{" "}
          <strong>{variants.reduce((sum, v) => sum + (v.stock || 0), 0)} pieces</strong>.
        </p>
      </div>

      {/* Product FAQs Builder */}
      <div className="bg-white p-4 md:p-6 shopify-border space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h4 className="text-xs font-bold uppercase tracking-widest text-primary">
            6. Product Specific FAQs
          </h4>
          <button
            type="button"
            onClick={() => setFaqs([...faqs, { question: "", answer: "" }])}
            className="text-xs text-primary font-bold hover:underline"
          >
            + Add FAQ
          </button>
        </div>
        <div className="space-y-4">
          {faqs.map((faq, idx) => (
            <div
              key={idx}
              className="p-4 bg-surface-container-lowest border border-outline-variant/40 space-y-2 rounded relative"
            >
              <div className="flex justify-between items-center">
                <span className="text-xs font-bold text-primary uppercase tracking-widest">
                  FAQ #{idx + 1}
                </span>
                <button
                  type="button"
                  onClick={() => setFaqs(faqs.filter((_, i) => i !== idx))}
                  className="text-destructive font-bold text-xs hover:underline"
                >
                  Remove
                </button>
              </div>
              <input
                value={faq.question}
                onChange={(e) => {
                  const copy = [...faqs];
                  copy[idx].question = e.target.value;
                  setFaqs(copy);
                }}
                placeholder="Question (e.g. Is this device fully unlocked?)"
                className="w-full border border-outline-variant/40 px-3 py-1.5 text-xs font-bold focus:border-primary bg-white"
              />
              <textarea
                rows={2}
                value={faq.answer}
                onChange={(e) => {
                  const copy = [...faqs];
                  copy[idx].answer = e.target.value;
                  setFaqs(copy);
                }}
                placeholder="Answer..."
                className="w-full border border-outline-variant/40 px-3 py-1.5 text-xs focus:border-primary bg-white"
              />
            </div>
          ))}
        </div>
      </div>

      {/* Action Buttons */}
      <div className="flex flex-col gap-3 pt-4 sm:flex-row">
        <button
          disabled={busy}
          className="bg-primary text-on-primary px-8 py-3 text-xs font-bold uppercase tracking-widest disabled:opacity-50 shadow-sm hover:opacity-90 transition-opacity"
        >
          {busy ? "Saving to Database…" : "Save Product Updates"}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="border border-outline px-8 py-3 text-xs font-bold uppercase tracking-widest hover:bg-surface-container transition-colors"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
