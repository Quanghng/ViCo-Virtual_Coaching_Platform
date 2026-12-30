function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0].toUpperCase()).join("");
}

/** A person's photo over their initials, which stay when there is none or it fails to load. Always next to the name. */
export function Avatar({ name, url, className = "size-11 bg-panel text-sm font-semibold" }: { name: string; url?: string | null; className?: string }) {
  return (
    <span aria-hidden="true" className={`relative grid shrink-0 place-items-center overflow-hidden rounded-full ${className}`}>
      {initials(name)}
      {/* eslint-disable-next-line @next/next/no-img-element -- a signed URL that expires must not go through the image optimizer */}
      {url && <img src={url} alt="" className="absolute inset-0 size-full object-cover" />}
    </span>
  );
}
