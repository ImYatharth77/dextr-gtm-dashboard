import styles from "./auth.module.css";

export default function AuthLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <main className={styles.wrap}>
      <div className={styles.card}>
        <div className={styles.brand}>Dextr GTM</div>
        {children}
      </div>
    </main>
  );
}
