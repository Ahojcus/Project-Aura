import { useEffect } from "react";
import { translateDom, type Language } from "./i18n";

export function useTranslateDom(language: Language) {
  useEffect(() => {
    let raf = 0;
    const run = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => translateDom(language));
    };
    run();

    if (language === "en" || typeof MutationObserver === "undefined") return;
    const observer = new MutationObserver(() => run());
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
    };
  }, [language]);
}