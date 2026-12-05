import { useState } from 'react'
import { BoutonCloturer } from './Cloture'
import { LienApprenant } from './LienApprenant'
import { BoutonDepart, StatutApprenant } from './SuiviApprenant'
import { PadSignature } from './PadSignature'
import { QrCodeEmargement } from './QrCodeEmargement'
import { aideLancement, consigneQr, dateCourte, heureLisible, horaires } from './reglesEmargement'

const SIGNEZ = 'Signez dans le cadre pour ouvrir la demi-journée.'

// RG-E06 : signature du formateur, puis « Signer et ouvrir la demi-journée »
function SignatureFormateur({ feuille, onLancer }) {
  const [signature, setSignature] = useState(null)
  const [erreur, setErreur] = useState(null)
  const [envoi, setEnvoi] = useState(false)
  const aide = aideLancement(feuille)

  async function ouvrir() {
    if (!signature) { setErreur(SIGNEZ); return }
    setEnvoi(true)
    setErreur(null)
    try {
      await onLancer(signature)
    } catch (e) {
      setErreur(e.message)
      setEnvoi(false)
    }
  }
  return (
    <section className="em-bloc" aria-labelledby="em-signature-titre">
      <h2 id="em-signature-titre">Signature du formateur</h2>
      <p className="em-aide">{feuille.formateur} · {feuille.attendus} apprenant{feuille.attendus > 1 ? 's' : ''} attendu{feuille.attendus > 1 ? 's' : ''}</p>
      <PadSignature onChange={(s) => { setSignature(s); setErreur(null) }} libelle="Signature du formateur" />
      {aide && <p className="em-aide" role="status">{aide}</p>}
      {erreur && <p className="mod-erreur" role="alert">{erreur}</p>}
      <button type="button" className="btn btn-primary" disabled={!feuille.lancement_possible || envoi} onClick={ouvrir}>
        {envoi ? 'Ouverture…' : 'Signer et ouvrir la demi-journée'}
      </button>
    </section>
  )
}

// RG-E07, RG-E08, RG-E29 : QR code, compteur, liste des apprenants ; SCRUM-268 : « Présent · 9 h 04 » quand il a
// signé (le retard vient avec SCRUM-270)
// SCRUM-269 : « Envoyer le lien » sur la ligne d'un apprenant qui n'a pas signé (RG-E13, RG-E42)
// SCRUM-270 : statuts (Présent, Retard · arrivé à…, Parti à…) et « Départ » (RG-E17), à jour toutes les 5 secondes
// SCRUM-271 : « Clôturer la demi-journée » (RG-E19)
function DemiJourneeOuverte({ feuille, chargerQr, envoyerLien, depart, cloturer }) {
  const [pleinEcran, setPleinEcran] = useState(false)
  return (
    <section className={`em-bloc em-ouverte${pleinEcran ? ' em-plein-ecran' : ''}`} aria-label="QR code de la demi-journée">
      <div className="em-qr-zone">
        <QrCodeEmargement charger={chargerQr} />
        <p className="em-aide">{consigneQr(feuille)}</p>
        <button type="button" className="btn btn-line btn-sm" onClick={() => setPleinEcran(!pleinEcran)}>
          {pleinEcran ? 'Quitter le plein écran' : 'Plein écran'}
        </button>
      </div>
      <div className="em-suivi">
        <p className="em-compteur"><b>{feuille.signes}/{feuille.attendus}</b> signés</p>
        <BoutonCloturer feuille={feuille} onCloturer={cloturer} />
        <p className="em-aide">Signature possible jusqu’à {heureLisible(feuille.heure_fin)}</p>
        <ul className="em-apprenants">
          {feuille.apprenants.map((a) => (
            <li key={a.nom}>
              <span>{a.nom}</span>
              <span className="em-ligne-droite">
                <LienApprenant apprenant={a} feuille={feuille} onEnvoyer={envoyerLien && (() => envoyerLien(a.id))} />
                <BoutonDepart apprenant={a} feuille={feuille} onDepart={depart && ((heure) => depart(a.id, heure))} />
                <StatutApprenant apprenant={a} />
              </span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}

// SCRUM-264, SCRUM-265 : écran du formateur pour une demi-journée, ouvert par son lien personnel ou depuis l'onglet
// Émargement (sur le poste du gestionnaire, le formateur signe dans le cadre). `onLancer(signature)` et `chargerQr()`
// appellent le serveur selon le cas ; `retour` : le lien « ← Retour ». SCRUM-269 : `envoyerLien(apprenant)` ;
// `feuille.message` : liens envoyés au lancement d'une demi-journée à distance, lien envoyé ou refus.
export function EcranDemiJournee({ feuille, onLancer, chargerQr, retour, envoyerLien, erreurLien, depart, cloturer }) {
  return (
    <div className="em-ecran">
      <header className="em-ecran-tete">
        {retour}
        <h1>Écran formateur · {dateCourte(feuille.date)} · {feuille.periode_libelle}</h1>
        <p className="em-aide">{feuille.formation} · {horaires(feuille)} · {feuille.lieu} · {feuille.formateur}</p>
      </header>
      {['A_VENIR', 'A_LANCER'].includes(feuille.statut) && <SignatureFormateur feuille={feuille} onLancer={onLancer} />}
      {feuille.message && <p className="em-message em-bloc" role="status">{feuille.message}</p>}
      {erreurLien && <p className="em-message em-message-ko em-bloc" role="alert">{erreurLien}</p>}
      {feuille.statut === 'EN_COURS' && <DemiJourneeOuverte feuille={feuille} chargerQr={chargerQr} envoyerLien={envoyerLien} depart={depart} cloturer={cloturer} />}
      {feuille.statut === 'NON_EMARGEE' && (
        <p className="em-bloc em-message">Cette demi-journée n’a pas été ouverte : elle ne peut plus être signée.</p>
      )}
      {feuille.statut === 'CLOTUREE' && (
        <p className="em-bloc em-message">
          {feuille.cloture_auto ? 'Demi-journée clôturée automatiquement, 30 minutes après l’heure de fin.' : 'Demi-journée clôturée.'}
          {' '}{feuille.signes}/{feuille.attendus} signés.
        </p>
      )}
    </div>
  )
}
