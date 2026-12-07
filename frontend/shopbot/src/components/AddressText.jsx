import { MapPin, ExternalLink } from 'lucide-react';

export default function AddressText({ address, compact = false }) {
  if (!address || !String(address).trim()) {
    return <span className="muted">Not shared</span>;
  }

  const raw = String(address).trim();
  const urlMatch = raw.match(/(https?:\/\/[^\s)]+)/i);
  const mapUrl = urlMatch ? urlMatch[1] : null;

  let textLabel = raw;
  if (mapUrl) {
    textLabel = raw
      .replace(`(${mapUrl})`, '')
      .replace(mapUrl, '')
      .replace(/[,\s]+$/, '')
      .trim();
  }

  const displayLabel = textLabel || 'Shared GPS Pin';
  const truncated = compact && displayLabel.length > 34 ? `${displayLabel.slice(0, 34)}…` : displayLabel;

  return (
    <span className="addr-wrap" title={raw}>
      <MapPin size={12} className="muted addr-icon" />
      <span>{truncated}</span>
      {mapUrl && (
        <a
          href={mapUrl}
          target="_blank"
          rel="noreferrer"
          className="map-link"
          onClick={(e) => e.stopPropagation()}
        >
          Map <ExternalLink size={11} />
        </a>
      )}
    </span>
  );
}
