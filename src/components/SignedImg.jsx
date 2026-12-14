import { useEffect, useState } from "react";
import { signedUrl, forgetUrl } from "../lib/signatures.js";

// An image from the private signatures bucket, opened through a short-lived link.
export default function SignedImg({ path, alt = "", className = "", style }) {
  const [src, setSrc] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    setSrc(null); setFailed(false);
    if (!path) return undefined;
    signedUrl(path).then((u) => { if (live) setSrc(u); }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [path]);
  if (!path) return null;
  if (failed) return <span className="sig-missing">image unavailable</span>;
  if (!src) return <span className={"sig-img-loading " + className} aria-hidden="true" />;
  return <img className={className} style={style} src={src} alt={alt} onError={() => { forgetUrl(path); setFailed(true); }} />;
}
