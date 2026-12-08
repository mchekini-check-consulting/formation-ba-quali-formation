import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import Icone from '../components/Icone'
import { dateCourte } from './reglesEmargement'
import { fichierFeuille, preuvesFeuille } from './serviceEmargement'

// SCRUM-271 (2/2, RG-E23 à RG-E25) : sur une feuille clôturée de l'onglet Émargement, « Feuille PDF » et « Preuves »
// ouvrent la même fenêtre plein écran (maquette prototype-sessions, .fv) : barre du haut (croix, titre, onglets
// « Feuille » et « Preuves », « Télécharger »), puis une page blanche centrée sur fond gris : la feuille PDF figée à
// la clôture, ou les preuves de signature (adresse IP masquée ; complète dans le fichier téléchargé). Gestionnaire
// seulement (contrôle du serveur).
const ONGLETS = [{ cle: 'feuille', libelle: 'Feuille' }, { cle: 'preuves', libelle: 'Preuves' }]
const nomFichier = (feuille, onglet) =>
  `${onglet === 'preuves' ? 'Preuves de signature' : 'Feuille d’émargement'} - ${dateCourte(feuille.date)} ${feuille.periode_libelle}.pdf`

function enregistrer(blob, nom) {
  const adresse = URL.createObjectURL(blob)
  const lien = document.createElement('a')
  lien.href = adresse
  lien.download = nom
  document.body.append(lien)
  lien.click()
  lien.remove()
  setTimeout(() => URL.revokeObjectURL(adresse), 1000)
}

function PageFeuille({ sessionId, feuille, titre, onErreur }) {
  const [adresse, setAdresse] = useState(null)
  useEffect(() => {
    let url = null
    let actif = true
    fichierFeuille(sessionId, feuille.id, 'pdf').then((blob) => {
      url = URL.createObjectURL(blob)
      if (actif) setAdresse(url)
    }).catch((e) => actif && onErreur(e.message))
    return () => {
      actif = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [sessionId, feuille.id, onErreur])
  if (!adresse) return <p className="fv-chargement">Chargement de la feuille…</p>
  return <div className="fv-page fv-page-pdf"><iframe className="fv-pdf" title={titre} src={`${adresse}#toolbar=0&view=FitH`} /></div>
}

function PagePreuves({ sessionId, feuille, onErreur }) {
  const [preuves, setPreuves] = useState(null)
  useEffect(() => {
    let actif = true
    preuvesFeuille(sessionId, feuille.id).then((p) => actif && setPreuves(p)).catch((e) => actif && onErreur(e.message))
    return () => { actif = false }
  }, [sessionId, feuille.id, onErreur])
  if (!preuves) return <p className="fv-chargement">Chargement des preuves…</p>
  return (
    <div className="fv-page fv-preuves">
      <div className="pv-faits">
        <span><b>{preuves.signatures}</b> signature{preuves.signatures > 1 ? 's' : ''}</span>
        <span>Horodatage du serveur</span>
        <span>Non modifiable</span>
      </div>
      <div className="pv-defile">
        <table className="pv-t">
          <thead><tr><th>Signataire</th><th>Heure</th><th>Mode</th><th>Appareil</th><th>Adresse IP</th></tr></thead>
          <tbody>
            {preuves.lignes.map((l, i) => (
              <tr key={i}>
                <td><b>{l.signataire}</b><span className="pv-s">{l.role}</span></td>
                <td><span className="pv-heure">{l.heure}</span><span className="pv-s">{l.date}</span></td>
                <td><span className="pv-mode">{l.mode}</span></td>
                <td>{l.appareil}</td>
                <td><code className="pv-ip">{l.adresse_ip}</code></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="pv-note">Preuves conservées au moins 3 ans avec les documents de la session. L’adresse IP complète figure dans le fichier téléchargé.</p>
    </div>
  )
}

export function FenetreFeuille({ sessionId, feuille, formation, ongletInitial = 'feuille', onFermer }) {
  const [onglet, setOnglet] = useState(ongletInitial)
  const [erreur, setErreur] = useState(null)
  const [envoi, setEnvoi] = useState(false)
  const fermer = useRef(onFermer)
  const ongletsRef = useRef({})
  useEffect(() => { fermer.current = onFermer })
  // Échap ferme la fenêtre ; le focus revient ensuite au bouton qui l'a ouverte
  useEffect(() => {
    const precedent = document.activeElement
    const echap = (e) => { if (e.key === 'Escape') fermer.current() }
    document.addEventListener('keydown', echap)
    return () => {
      document.removeEventListener('keydown', echap)
      if (precedent && document.contains(precedent)) precedent.focus()
    }
  }, [])
  const titre = [formation, dateCourte(feuille.date), feuille.periode_libelle.toLowerCase()].filter(Boolean).join(' · ')
  const choisir = (cle) => { setErreur(null); setOnglet(cle) }
  // Flèches gauche / droite entre les onglets (rôle tab)
  const auClavier = (e) => {
    if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return
    const suivant = ONGLETS[(ONGLETS.findIndex((o) => o.cle === onglet) + 1) % ONGLETS.length].cle
    choisir(suivant)
    ongletsRef.current[suivant]?.focus()
  }
  async function telecharger() {
    setErreur(null)
    setEnvoi(true)
    try {
      enregistrer(await fichierFeuille(sessionId, feuille.id, onglet === 'preuves' ? 'preuves' : 'pdf'), nomFichier(feuille, onglet))
    } catch (e) {
      setErreur(e.message)
    } finally {
      setEnvoi(false)
    }
  }
  return createPortal(
    <div className="fv" role="dialog" aria-modal="true" aria-labelledby="fv-titre">
      <div className="fv-haut">
        <button type="button" className="fv-x" aria-label="Fermer" onClick={onFermer}><Icone nom="x" taille={18} /></button>
        <h2 id="fv-titre">{titre}</h2>
        <div className="fv-onglets" role="tablist" aria-label="Feuille ou preuves">
          {ONGLETS.map((o) => (
            <button key={o.cle} type="button" role="tab" id={`fv-onglet-${o.cle}`} aria-selected={onglet === o.cle}
              aria-controls="fv-contenu" tabIndex={onglet === o.cle ? 0 : -1} className={onglet === o.cle ? 'actif' : ''}
              ref={(el) => { ongletsRef.current[o.cle] = el }} onClick={() => choisir(o.cle)} onKeyDown={auClavier}>
              {o.libelle}
            </button>
          ))}
        </div>
        <button type="button" className="btn btn-primary fv-telecharger" onClick={() => { void telecharger() }} disabled={envoi}
          aria-label={onglet === 'preuves' ? 'Télécharger les preuves' : 'Télécharger la feuille PDF'}>
          <Icone nom="telecharger" taille={16} /> Télécharger
        </button>
      </div>
      <div className="fv-corps" id="fv-contenu" role="tabpanel" aria-labelledby={`fv-onglet-${onglet}`}>
        {erreur && <p className="fv-erreur" role="alert">{erreur}</p>}
        {!erreur && onglet === 'feuille' && <PageFeuille sessionId={sessionId} feuille={feuille} titre={titre} onErreur={setErreur} />}
        {!erreur && onglet === 'preuves' && <PagePreuves sessionId={sessionId} feuille={feuille} onErreur={setErreur} />}
      </div>
    </div>,
    document.body,
  )
}

export function FichiersFeuille({ sessionId, feuille, formation }) {
  const [ouverte, setOuverte] = useState(null) // 'feuille' | 'preuves'
  return (
    <>
      <button type="button" className="btn btn-line btn-sm" onClick={() => setOuverte('feuille')}>Feuille PDF</button>
      <button type="button" className="btn btn-line btn-sm" onClick={() => setOuverte('preuves')}>Preuves</button>
      {ouverte && (
        <FenetreFeuille sessionId={sessionId} feuille={feuille} formation={formation} ongletInitial={ouverte}
          onFermer={() => setOuverte(null)} />
      )}
    </>
  )
}
