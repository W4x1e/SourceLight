import { useCallback, useEffect, useState } from "react";
import { t } from "../../src/i18n";
import { api, type LinkStatus } from "./api";
import Home from "./Home";
import Pair from "./Pair";
import { phoneText } from "./text";

/** Pairing until a computer is paired; then the two libraries. */
export default function App() {
  const [status, setStatus] = useState<LinkStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The phone's own photos work without a computer.
  const [skipped, setSkipped] = useState(false);
  // Pairing again with a computer that removed this phone, keeping its copy
  // of the library and what is waiting to go.
  const [again, setAgain] = useState(false);

  const refresh = useCallback(() => {
    api
      .linkStatus()
      .then(setStatus)
      .catch((e) => setError(phoneText(e)));
  }, []);
  useEffect(refresh, [refresh]);

  if (error) return <p className="p-6 text-caption text-danger">{error}</p>;
  if (!status) return null;
  if (again) {
    const done = () => {
      setAgain(false);
      refresh();
    };
    return <Pair platform={status.platform} onPaired={done} onSkip={done} skipLabel={t("common.cancel")} />;
  }
  if (status.desktop)
    return (
      <Home
        key="paired"
        desktop={status.desktop}
        platform={status.platform}
        onPair={() => setAgain(true)}
        onForgot={refresh}
      />
    );
  if (skipped)
    return (
      <Home
        key="unpaired"
        desktop={null}
        platform={status.platform}
        onPair={() => setSkipped(false)}
        onForgot={refresh}
      />
    );
  return <Pair platform={status.platform} onPaired={refresh} onSkip={() => setSkipped(true)} />;
}
