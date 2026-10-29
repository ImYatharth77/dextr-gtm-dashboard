import { DextrMark } from "@/components/logo";
import styles from "./auth.module.css";

export default function AuthLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <main className={styles.wrap}>
      <div className={styles.glow} aria-hidden="true" />
      <div className={styles.card}>
        <div className={styles.brand}>
          <span className={styles.mark}>
            <DextrMark size={20} />
          </span>
          <span>
            <span className={styles.title}>Dextr AI</span>
            <span className={styles.subtitle}>Company dashboard</span>
          </span>
        </div>
        {children}
      </div>
    </main>
  );
}
