import { useEffect, useState, type RefObject } from 'react';

/** 阅读进度：按目标元素在视口中的位置估算 0-100 */
export function useReadingProgress(target: RefObject<HTMLElement | null>): number {
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    const update = () => {
      const element = target.current;
      if (!element) return;
      const rect = element.getBoundingClientRect();
      const total = Math.max(rect.height - window.innerHeight * 0.55, 1);
      const scrolled = Math.min(Math.max(-rect.top + 96, 0), total);
      setProgress(Math.round((scrolled / total) * 100));
    };

    update();
    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    return () => {
      window.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, [target]);

  return progress;
}
