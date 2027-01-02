import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import ts from "typescript";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const req = createRequire(import.meta.url);
const React = req("react");
const { renderToStaticMarkup } = req("react-dom/server");

export function createNavTestLoader(state) {
  const cache = new Map();

  function MockLink({ href, children, onClick, ...props }) {
    return React.createElement("a", { href, onClick, ...props }, children);
  }

  const Plain = ({ children }) => children ?? null;
  const Content = ({ children }) => React.createElement("div", { role: "menu" }, children);
  const Item = ({ children }) => children;
  const Trigger = ({ children, ...props }) => React.createElement("button", props, children);

  const accountReact = new Proxy(React, {
    get(target, key) {
      if (key === "useState" && state.accountOpen) {
        return function useAccountState(initial) {
          const caller = (new Error().stack || "").split("\n").slice(2, 4).join(" ");
          if (initial === false && caller.includes("NavAuthControl") && !state.usedAccountState) {
            state.usedAccountState = true;
            return target.useState(true);
          }
          return target.useState(initial);
        };
      }
      return target[key];
    },
  });

  const common = {
    "next/link": { default: MockLink, __esModule: true },
    "next/navigation": { usePathname: () => state.pathname ?? "/", useRouter: () => ({ refresh() {}, push() {} }) },
  };

  function resolve(base) {
    for (const c of [base, base + ".ts", base + ".tsx", path.join(base, "index.ts")]) {
      if (existsSync(c) && /\.(ts|tsx|js|mjs|json)$/.test(c)) return c;
    }
    throw new Error("Cannot resolve " + base);
  }

  function load(file) {
    const abs = resolve(file);
    const rel = path.relative(root, abs).split(path.sep).join("/");
    if (rel === "components/ViewerCoachProvider.tsx") {
      return { useViewerCoach: () => state.viewer, resetViewerCoachCache() {} };
    }
    if (state.expandDesktop && rel === "components/ui/dropdown-menu.tsx") {
      return { DropdownMenu: Plain, DropdownMenuContent: Content, DropdownMenuItem: Item, DropdownMenuTrigger: Trigger };
    }
    if (cache.has(abs)) return cache.get(abs).exports;
    const out = ts.transpileModule(readFileSync(abs, "utf8"), {
      fileName: abs,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    }).outputText;
    const mod = { exports: {} };
    cache.set(abs, mod);
    const localRequire = (name) => {
      if (name in common) return common[name];
      if (name === "react" && rel === "components/NavAuthControl.tsx") return accountReact;
      if (name.startsWith("@/")) return load(path.join(root, name.slice(2)));
      if (name.startsWith(".")) return load(path.resolve(path.dirname(abs), name));
      return req(name);
    };
    vm.runInThisContext("(function(exports, require, module) {" + out + "\n})", { filename: abs })(mod.exports, localRequire, mod);
    return mod.exports;
  }
  return (rel) => load(path.join(root, rel));
}

export function renderNav(viewer, { pathname = "/", expandDesktop = true, accountOpen = true } = {}) {
  const state = { viewer, pathname, expandDesktop, accountOpen, usedAccountState: false };
  const load = createNavTestLoader(state);
  const { SiteNav } = load("components/SiteNav.tsx");
  const { MobileNavContent } = load("components/MobileNav.tsx");
  const desktop = renderToStaticMarkup(React.createElement(SiteNav, { weekLabel: "Week 1" }));
  let closed = 0;
  const mobile = renderToStaticMarkup(React.createElement(MobileNavContent, {
    pathname,
    viewer,
    onNavigate: () => { closed += 1; },
  }));
  return { load, desktop, mobile, closed: () => closed };
}
