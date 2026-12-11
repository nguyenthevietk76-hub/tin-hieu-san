import { useEffect, useState } from "react";
import type { Company, CompanyDetail, EventRec, FinSummary, Forecast, Meta, Stats } from "./types";
import { bandOf } from "./labels";

const BASE = `${import.meta.env.BASE_URL}data/`;
const cache = new Map<string, Promise<unknown>>();

export function load<T>(path: string): Promise<T> {
  if (!cache.has(path)) {
    const p = fetch(BASE + path).then((r) => {
      if (!r.ok) throw new Error(`${r.status} ${path}`);
      return r.json();
    }).then((j) => (path === "companies.json" ? withBands(j as Company[]) : j));
    p.catch(() => cache.delete(path));
    cache.set(path, p);
  }
  return cache.get(path) as Promise<T>;
}

/** Mức rủi ro tính lại từ bách phân vị theo bốn nhóm của đề tài (dữ liệu cũ có thể còn ngưỡng 90/75/50). */
function withBands(cs: Company[]): Company[] {
  for (const c of cs) {
    const b1 = bandOf(c.pct1), b2 = bandOf(c.pct2);
    if (b1) c.band1 = b1;
    if (b2) c.band2 = b2;
  }
  return cs;
}

export interface Async<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
}

export function useData<T>(path: string | null): Async<T> {
  const [state, setState] = useState<Async<T>>({ data: null, error: null, loading: !!path });
  useEffect(() => {
    if (!path) return;
    let alive = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    load<T>(path)
      .then((data) => alive && setState({ data, error: null, loading: false }))
      .catch((e) => alive && setState({ data: null, error: String(e.message || e), loading: false }));
    return () => {
      alive = false;
    };
  }, [path]);
  return state;
}

export const useCompanies = () => useData<Company[]>("companies.json");
export const useEvents = () => useData<EventRec[]>("events.json");
export const useMeta = () => useData<Meta>("meta.json");
export const useStats = () => useData<Stats>("stats.json");
export const useFinance = () => useData<FinSummary>("finance.json");
export const useForecast = () => useData<Forecast>("forecast.json");
export const useCompany = (t: string | undefined) =>
  useData<CompanyDetail>(t ? `company/${encodeURIComponent(t.toUpperCase())}.json` : null);
