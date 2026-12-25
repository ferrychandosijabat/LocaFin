import React, { useMemo, useState } from "react";
import { ArrowLeft, Check, Plus, Search, X } from "lucide-react";
import { CategoryIcon } from "./CategoryVisuals";
import { CategoryDetail } from "../lib/api";

interface CategoryPickerPageProps {
  title?: string;
  categories: CategoryDetail[];
  selectedCategory: string;
  selectedSubcategory?: string;
  initialTab?: "INCOME" | "EXPENSE";
  /** When true, selecting a parent category picks it directly (ignoring subcategory). */
  allowSubcategories?: boolean;
  onSelect: (categoryName: string, subcategoryName: string) => void;
  onBack: () => void;
  onAddNew?: (activeTab: "INCOME" | "EXPENSE") => void;
  onQuickAddSubcategory?: (categoryName: string, subName: string) => Promise<void>;
}

export const CategoryPickerPage: React.FC<CategoryPickerPageProps> = ({
  title = "Select Category",
  categories,
  selectedCategory,
  selectedSubcategory = "",
  initialTab = "EXPENSE",
  allowSubcategories = true,
  onSelect,
  onBack,
  onAddNew,
  onQuickAddSubcategory,
}) => {
  const [catTab, setCatTab] = useState<"INCOME" | "EXPENSE">(initialTab);
  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [subTargetCat, setSubTargetCat] = useState<string | null>(null);
  const [newSubName, setNewSubName] = useState("");
  const [subBusy, setSubBusy] = useState(false);

  const filteredCategories = useMemo(() => {
    const q = search.trim().toLowerCase();
    return categories
      .filter((c) => {
        if (c.name === "Transfer") return false;
        const cType = c.type || "EXPENSE";
        if (!q && cType !== catTab) return false;
        if (!q) return true;
        if (c.name.toLowerCase().includes(q)) return true;
        return (
          allowSubcategories &&
          (c.subcategories || []).some((s) => s.name.toLowerCase().includes(q))
        );
      })
      .map((c) => {
        if (!q || !allowSubcategories) return c;
        const catMatches = c.name.toLowerCase().includes(q);
        const subs = catMatches
          ? c.subcategories || []
          : (c.subcategories || []).filter((s) =>
              s.name.toLowerCase().includes(q)
            );
        return { ...c, subcategories: subs };
      });
  }, [categories, catTab, search, allowSubcategories]);

  const handleCreateSub = async (catName: string) => {
    if (!onQuickAddSubcategory || !newSubName.trim()) return;
    setSubBusy(true);
    try {
      await onQuickAddSubcategory(catName, newSubName.trim());
      setNewSubName("");
      setSubTargetCat(null);
    } finally {
      setSubBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-xl space-y-3">
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="flex items-center justify-between px-3 py-2.5">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onBack}
              aria-label="Kembali"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-700 hover:bg-slate-100"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            <h2 className="text-base font-bold text-slate-900">{title}</h2>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setSearchOpen((v) => {
                  if (v) setSearch("");
                  return !v;
                });
              }}
              aria-label="Cari kategori"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-700 hover:bg-slate-100"
            >
              {searchOpen ? <X className="h-4 w-4" /> : <Search className="h-4 w-4" />}
            </button>
            {onAddNew && (
              <button
                type="button"
                onClick={() => onAddNew(catTab)}
                title="Tambah Kategori Baru"
                aria-label="Tambah Kategori Baru"
                className="inline-flex h-8 items-center gap-1 rounded-lg bg-teal-700 px-2.5 text-xs font-semibold text-white hover:bg-teal-800"
              >
                <Plus className="h-4 w-4" />
                <span>Tambah</span>
              </button>
            )}
          </div>
        </div>

        {searchOpen && (
          <div className="border-t border-slate-100 px-3 py-2">
            <input
              type="text"
              autoFocus
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari kategori atau subkategori..."
              className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
            />
          </div>
        )}

        <div className="grid grid-cols-2 border-t border-slate-100 text-xs font-bold">
          {(["INCOME", "EXPENSE"] as const).map((t) => {
            const active = catTab === t;
            return (
              <button
                key={t}
                type="button"
                onClick={() => setCatTab(t)}
                className={`border-b-2 py-2.5 text-center tracking-wide transition ${
                  active
                    ? "border-teal-700 text-slate-900"
                    : "border-transparent text-slate-500 hover:text-slate-700"
                }`}
              >
                {t}
              </button>
            );
          })}
        </div>
      </div>

      <div className="space-y-1 rounded-xl border border-slate-200 bg-white p-2.5 shadow-sm">
        {filteredCategories.map((c) => {
          const catSelected =
            selectedCategory === c.name && (!allowSubcategories || !selectedSubcategory);
          const subs = allowSubcategories ? c.subcategories || [] : [];
          const catColor = c.color || "#0F766E";
          return (
            <div key={c.name} className="space-y-0.5">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => onSelect(c.name, "")}
                  className="flex min-w-0 flex-1 items-center justify-between gap-3 rounded-xl px-2.5 py-2 text-left transition hover:bg-slate-50"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <span
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white shadow-sm"
                      style={{ backgroundColor: catColor }}
                    >
                      <CategoryIcon icon={c.icon || "tag"} className="h-5 w-5" />
                    </span>
                    <span className="truncate text-sm font-bold text-slate-900">
                      {c.name}
                    </span>
                  </div>
                  <span
                    className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 transition ${
                      catSelected
                        ? "border-teal-600 bg-teal-600 text-white"
                        : "border-slate-300 bg-transparent"
                    }`}
                  >
                    {catSelected && <Check className="h-3.5 w-3.5 stroke-[3]" />}
                  </span>
                </button>
                {onQuickAddSubcategory && (
                  <button
                    type="button"
                    onClick={() => {
                      setSubTargetCat((prev) => (prev === c.name ? null : c.name));
                      setNewSubName("");
                    }}
                    title={`Tambah subkategori ke ${c.name}`}
                    className="shrink-0 rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-semibold text-teal-700 hover:bg-teal-50"
                  >
                    + Sub
                  </button>
                )}
              </div>

              {onQuickAddSubcategory && subTargetCat === c.name && (
                <div className="ml-12 flex items-center gap-1.5 py-1 pr-2">
                  <input
                    type="text"
                    value={newSubName}
                    onChange={(e) => setNewSubName(e.target.value)}
                    placeholder={`Subkategori baru untuk ${c.name}...`}
                    className="min-w-0 flex-1 rounded-lg border border-slate-300 px-2.5 py-1 text-xs"
                  />
                  <button
                    type="button"
                    disabled={subBusy || !newSubName.trim()}
                    onClick={() => handleCreateSub(c.name)}
                    className="rounded-lg bg-teal-700 px-2.5 py-1 text-xs font-semibold text-white disabled:opacity-60"
                  >
                    Simpan
                  </button>
                </div>
              )}

              {subs.length > 0 && (
                <div className="ml-7 border-l border-dashed border-slate-300 pl-4">
                  {subs.map((sub) => {
                    const subSelected =
                      selectedCategory === c.name && selectedSubcategory === sub.name;
                    return (
                      <button
                        key={sub.id}
                        type="button"
                        onClick={() => onSelect(c.name, sub.name)}
                        className="flex w-full items-center justify-between gap-3 rounded-xl px-2.5 py-2 text-left transition hover:bg-slate-50"
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-3">
                          <span
                            className="h-2.5 w-2.5 shrink-0 rounded-full"
                            style={{ backgroundColor: catColor }}
                          />
                          <span className="truncate text-sm font-medium text-slate-800">
                            {sub.name}
                          </span>
                        </div>
                        <span
                          className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 transition ${
                            subSelected
                              ? "border-teal-600 bg-teal-600 text-white"
                              : "border-slate-300 bg-transparent"
                          }`}
                        >
                          {subSelected && <Check className="h-3.5 w-3.5 stroke-[3]" />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}

        {filteredCategories.length === 0 && (
          <div className="py-8 text-center text-xs text-slate-500">
            Tidak ada kategori yang cocok.
          </div>
        )}
      </div>
    </div>
  );
};
