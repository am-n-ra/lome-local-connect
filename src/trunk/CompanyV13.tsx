import { ArrowLeft, Package } from 'lucide-react';
import { Skeleton } from './Skeleton';
import { OmniQr } from './OmniQr';
import { entityQrPayload } from './entity-qr';
import { QR_ROLE_DEFINITIONS } from '../domain/omni-core-rules';
import type { SellerCatalogueProduct, SellerCatalogueResult } from './types';

type CompanyV13Props = { onClose: () => void; onProducts: () => void; catalogue: SellerCatalogueResult | null };

export function CompanyV13({ onClose, onProducts, catalogue }: CompanyV13Props) {
  if (!catalogue || !catalogue.authorized) return (
    <section className="sheet h-mid" data-sheet="company" role="region" aria-label="Fiche de l’entité">
      <div className="handle" />
      <div className="sheet-head">
        <div><div className="eyebrow">Fiche de l’entité</div><h1>Mon entité</h1></div>
        <button type="button" className="sheet-close" onClick={onClose} aria-label="Fermer"><ArrowLeft size={15} /></button>
      </div>
      <Skeleton variant="pitem" count={3} />
    </section>
  );

  const byFacility = new Map<string, SellerCatalogueProduct[]>();
  for (const product of catalogue.products) {
    const key = product.entityId ?? product.facilityId ?? 'sans-lieu';
    const list = byFacility.get(key) ?? [];
    list.push(product);
    byFacility.set(key, list);
  }

  const availabilityCount = (products: SellerCatalogueProduct[]): { enStock: number; aValider: number } =>
    products.reduce((counts, product) => {
      if (product.stockLoueOmni > 0) counts.enStock += 1;
      else counts.aValider += 1;
      return counts;
    }, { enStock: 0, aValider: 0 });

  const totalStock = (products: SellerCatalogueProduct[]): number =>
    products.reduce((sum, product) => sum + product.stockLoueOmni, 0);

  return (
    <section className="sheet h-mid" data-sheet="company" role="region" aria-label="Fiche de l’entité">
      <div className="handle" />
      <div className="sheet-head">
        <div><div className="eyebrow">Fiche de l’entité</div><h1>Mon entité</h1></div>
        <button type="button" className="sheet-close" onClick={onClose} aria-label="Fermer"><ArrowLeft size={15} /></button>
      </div>
      <div className="editorial-banner holiday mt-8">
        <div>
          <span className="holiday-pill-badge">{QR_ROLE_DEFINITIONS.entity.badge}</span>
          <h3>{QR_ROLE_DEFINITIONS.entity.title}</h3>
          <p>{QR_ROLE_DEFINITIONS.entity.summary} Distinct du {QR_ROLE_DEFINITIONS.transaction.title} présenté en caisse.</p>
        </div>
      </div>
      <div className="cardbox mt-10">
        <div className="inline-action-row">
          <div>
            <b>Entité Omni</b>
            <br />
            <span className="tiny muted">{catalogue.facilities.length} facilité{catalogue.facilities.length > 1 ? 's' : ''} · mis à jour à l'ouverture</span>
          </div>
          <span className={`status ${catalogue.catalogReady ? 'ok' : 'dash'}`}>{catalogue.catalogReady ? 'Catalogue prêt' : 'Catalogue incomplet'}</span>
        </div>
      </div>
      {[...byFacility.entries()].map(([entityId, products]) => {
        const counts = availabilityCount(products);
        const entityName = products[0]?.entityName ?? 'Entité';
        const placeNames = [...new Set(products.map((p) => p.facilityName).filter((n): n is string => Boolean(n)))];
        const placeSummary = placeNames.length > 0 ? placeNames.join(', ') : 'sans lieu (offre mobile / immatérielle)';
        const entityUuid = /^[0-9a-fA-F-]{36}$/.test(entityId) ? entityId : null;
        const qrPayload = entityUuid ? entityQrPayload(entityUuid, window.location.origin) : null;
        return (
          <div className="cardbox mt-8" key={entityId}>
            <div className="inline-action-row">
              <div>
                <b>{entityName}</b>
                <br />
                <span className="tiny muted">{placeSummary}</span>
              </div>
              <span className="status gray tabular">{products.length} offre{products.length > 1 ? 's' : ''}</span>
            </div>
            <div className="kv mt-6"><span>Stock Omni</span><b className="tabular">{totalStock(products)} unités</b></div>
            <div className="kv"><span>Disponibilité</span><b className="tabular">{counts.enStock > 0 ? `${counts.enStock} En stock` : '0 En stock'}{counts.aValider > 0 ? ` · ${counts.aValider} à valider` : ''}</b></div>
            {qrPayload && (
              <div className="entity-qr-wrap">
                <OmniQr value={qrPayload} size={136} />
                <span className="entity-qr-caption">QR public : affichez-le en boutique. Votre client le scanne, la remise Omni s’applique.</span>
              </div>
            )}
            <div className="btnrow mt-8">
              <button className="btn ghost sm" type="button" onClick={onProducts}><Package size={13} /> Mes offres</button>
            </div>
          </div>
        );
      })}
      {byFacility.size === 0 && <p className="sub mt-8">Aucune entité enregistrée.</p>}
    </section>
  );
}