import styles from "./layout.module.css";

// A folded S, also used for the app tile and the empty editor.
export function StudioMark() {
  return (
    <svg aria-hidden="true" className={styles.mark} viewBox="0 0 32 32" fill="currentColor">
      <path d="M2 10 20 1l10 5-18 9z" />
      <path d="M2 13 12 18l18-9v8l-18 9-10-5z" opacity=".72" />
      <path d="m2 24 10 5 18-9v3L12 32 2 27z" />
    </svg>
  );
}

// Decorative contour lines, scaled to the available pane rather than the viewport.
export function Contours() {
  return (
    <svg aria-hidden="true" className={styles.contours} viewBox="0 0 1000 350" preserveAspectRatio="none">
      {Array.from({ length: 34 }, (_, n) => (
        <path
          key={n}
          vectorEffect="non-scaling-stroke"
          d={`M-10 ${105 + n * 6} C180 ${-65 + n * 11} 295 ${345 - n * 4} 525 ${217 + n * 3} S840 ${-62 + n * 13} 1010 ${77 + n * 5}`}
        />
      ))}
    </svg>
  );
}
