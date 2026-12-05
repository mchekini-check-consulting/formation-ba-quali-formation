import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { PadSignature } from './PadSignature'
import { heureLisible } from './reglesEmargement'
import {
  demanderCode, etatPresence, lienApprenant, pasMoi, scannerQr, signerParLien, signerPresence, verifierCode,
} from './serviceEmargement'
import './emargement.css'

// SCRUM-265 (RG-E07, RG-E08) : page ouverte en scannant le QR code, sur le téléphone de l'apprenant, sans compte.
// SCRUM-268 (RG-E09 à RG-E12, maquette prototype-sessions › Démo) : « Qui êtes-vous ? », code à 6 chiffres reçu par
// e-mail, signature au doigt, « Présence enregistrée à 9 h 04 ✓ », « Vous avez déjà signé à … », « Ce n'est pas moi ».
// Le QR code ne vaut que quelques secondes : le scan donne un laissez-passer (`acces`), gardé pour l'onglet (page
// rechargée). Les refus du serveur (« Ce QR code a expiré… », « La demi-journée est terminée. ») s'affichent tels quels.
const cle = (jeton) => `emargement-acces-${jeton}`
function lireAcces(jeton) {
  try { return sessionStorage.getItem(cle(jeton)) } catch { return null }
}
function garderAcces(jeton, acces) {
  try { sessionStorage.setItem(cle(jeton), acces) } catch { /* navigation privée : sans reprise après rechargement */ }
}

async function ouvrir(jeton) {
  try {
    const page = await scannerQr(jeton)
    garderAcces(jeton, page.acces)
    return page
  } catch (e) {
    const acces = e.code === 'QR_EXPIRE' && lireAcces(jeton)
    if (!acces) throw e
    return { ...(await etatPresence(acces)), acces }
  }
}

function Choisir({ page, onCode }) {
  const [erreur, setErreur] = useState(null)
  const [envoi, setEnvoi] = useState(null)
  async function choisir(apprenant) {
    setEnvoi(apprenant.id)
    setErreur(null)
    try {
      onCode({ ...apprenant, ...(await demanderCode(page.acces, apprenant.id)) })
    } catch (e) {
      setErreur(e.message)
      setEnvoi(null)
    }
  }
  return (
    <section className="em-tel-etape" aria-labelledby="em-tel-qui">
      <h2 id="em-tel-qui">Qui êtes-vous ?</h2>
      <ul className="em-tel-noms">
        {page.apprenants.map((a) => (
          <li key={a.id}>
            <button type="button" className="em-tel-nom" disabled={envoi !== null} onClick={() => choisir(a)}>
              {a.nom}{a.entreprise && <span>{a.entreprise}</span>}
            </button>
          </li>
        ))}
      </ul>
      {erreur && <p className="em-message em-message-ko" role="alert">{erreur}</p>}
    </section>
  )
}

function Code({ page, envoye, onReconnu, onRetour, onNouveauCode }) {
  const [code, setCode] = useState('')
  const [erreur, setErreur] = useState(null)
  const [perime, setPerime] = useState(false)
  const [envoi, setEnvoi] = useState(false)
  async function valider(e) {
    e.preventDefault()
    if (!/^\d{6}$/.test(code)) { setErreur('Saisissez les 6 chiffres du code reçu par e-mail.'); return }
    setEnvoi(true)
    try {
      onReconnu(await verifierCode(page.acces, envoye.id, code))
    } catch (err) {
      setErreur(err.message)
      setPerime(err.code === 'CODE_PERIME')
      setCode('')
      setEnvoi(false)
    }
  }
  async function nouveauCode() {
    setErreur(null)
    try {
      onNouveauCode(await demanderCode(page.acces, envoye.id))
      setPerime(false)
    } catch (err) {
      setErreur(err.message)
    }
  }
  return (
    <form className="em-tel-etape" aria-labelledby="em-tel-verification" onSubmit={valider} noValidate>
      <h2 id="em-tel-verification">Vérification</h2>
      <p>Nous avons envoyé un code à 6 chiffres à <b>{envoye.email_masque}</b>. Il est valable 10 minutes.</p>
      {!perime && (
        <label className="em-tel-etape">
          Code reçu
          <input className="em-tel-code" value={code} inputMode="numeric" autoComplete="one-time-code" maxLength={6}
            onChange={(e) => { setCode(e.target.value.replace(/\D/g, '')); setErreur(null) }} />
        </label>
      )}
      {erreur && <p className="em-message em-message-ko" role="alert">{erreur}</p>}
      {perime
        ? <button type="button" className="btn btn-primary" onClick={nouveauCode}>Recevoir un nouveau code</button>
        : <button type="submit" className="btn btn-primary" disabled={envoi}>{envoi ? 'Vérification…' : 'Valider'}</button>}
      <span className="em-tel-liens">
        {!perime && <button type="button" className="em-lien" onClick={nouveauCode}>Recevoir un nouveau code</button>}
        <button type="button" className="em-lien" onClick={onRetour}>Ce n’est pas moi</button>
      </span>
    </form>
  )
}

// `signer(signature)` : par le téléphone reconnu (QR code) ou par le lien personnel (SCRUM-269, sans « Ce n'est pas
// moi » : le lien est déjà au nom de l'apprenant)
function Signer({ page, signer, onSigne, onPasMoi, lien = false }) {
  const [signature, setSignature] = useState(null)
  const [erreur, setErreur] = useState(null)
  const [envoi, setEnvoi] = useState(false)
  async function valider() {
    if (!signature) { setErreur('Signez avec le doigt dans le cadre pour confirmer votre présence.'); return }
    setEnvoi(true)
    try {
      onSigne(await signer(signature))
    } catch (e) {
      setErreur(e.message)
      setEnvoi(false)
    }
  }
  return (
    <section className="em-tel-etape" aria-labelledby="em-tel-bonjour">
      <h2 id="em-tel-bonjour">Bonjour {page.prenom}</h2>
      <p>Signez avec le doigt pour confirmer votre présence{lien ? ' (lien personnel)' : ''}.</p>
      <PadSignature onChange={(s) => { setSignature(s); setErreur(null) }} libelle="Votre signature" />
      {erreur && <p className="em-message em-message-ko" role="alert">{erreur}</p>}
      <button type="button" className="btn btn-primary" disabled={envoi} onClick={valider}>
        {envoi ? 'Enregistrement…' : 'Valider ma présence'}
      </button>
      {onPasMoi && (
        <span className="em-tel-liens"><button type="button" className="em-lien" onClick={onPasMoi}>Ce n’est pas moi</button></span>
      )}
    </section>
  )
}

function Fin({ titre, texte, children }) {
  return (
    <section className="em-tel-etape em-tel-fin" role="status">
      <span className="em-tel-coche" aria-hidden="true">✓</span>
      <h2>{titre}</h2>
      <p>{texte}</p>
      {children}
    </section>
  )
}

export function PageScan() {
  const { jeton } = useParams()
  const [page, setPage] = useState(null)
  const [erreur, setErreur] = useState(null)
  const [envoye, setEnvoye] = useState(null) // code envoyé : { id, nom, email_masque }
  useEffect(() => { ouvrir(jeton).then(setPage).catch(setErreur) }, [jeton])

  const suivante = (etat) => { setEnvoye(null); setPage({ ...etat, acces: page.acces }) }
  async function retirerLien() {
    try {
      suivante(await pasMoi(page.acces))
    } catch (e) {
      setErreur(e)
    }
  }

  let etape = null
  if (page && envoye) {
    etape = <Code page={page} envoye={envoye} onReconnu={suivante} onRetour={() => setEnvoye(null)}
      onNouveauCode={(r) => setEnvoye({ ...envoye, ...r })} />
  } else if (page?.etape === 'CHOISIR') {
    etape = <Choisir page={page} onCode={setEnvoye} />
  } else if (page?.etape === 'SIGNER') {
    etape = <Signer page={page} signer={(s) => signerPresence(page.acces, s)} onSigne={suivante} onPasMoi={retirerLien} />
  } else if (page?.etape === 'AUTRE_GROUPE') {
    etape = (
      <section className="em-tel-etape" role="status">
        <h2>Ce QR code n’est pas celui de votre groupe</h2>
        <p>Scannez le QR code affiché par le formateur de votre groupe.</p>
        <span className="em-tel-liens"><button type="button" className="em-lien" onClick={retirerLien}>Ce n’est pas moi</button></span>
      </section>
    )
  }
  return <Telephone page={page} erreur={erreur} etape={etape || <Terminee page={page} />} chargement="Vérification du QR code…" />
}

// Signé ou déjà signé (RG-E11, RG-E12) : QR code ou lien personnel
function Terminee({ page }) {
  if (page?.etape === 'SIGNE') {
    return <Fin titre={`Présence enregistrée à ${heureLisible(page.signe_a)} ✓`} texte={`Merci ${page.prenom}, bonne formation !`} />
  }
  if (page?.etape === 'DEJA_SIGNE') {
    return <Fin titre={`Vous avez déjà signé à ${heureLisible(page.signe_a)}.`} texte="Une seule signature par demi-journée." />
  }
  return null
}

function Telephone({ page, erreur, etape, chargement }) {
  return (
    <main className="em-public em-telephone">
      <h1>Émargement</h1>
      {!page && !erreur && <p className="chargement">{chargement}</p>}
      {erreur && <p className="em-message em-message-ko" role="alert">{erreur.message}</p>}
      {page && !erreur && (
        <>
          <div className="em-message em-tel-tete">
            <b>{page.formation}</b>
            <span>{page.date_libelle} · {page.periode_libelle} · signature possible jusqu’à {heureLisible(page.heure_fin)}</span>
          </div>
          {etape}
        </>
      )}
    </main>
  )
}

// SCRUM-269 (RG-E13) : lien personnel de secours reçu par e-mail : la signature directement, au nom de l'apprenant,
// sans code ni choix du nom ; refusé avant l'ouverture et après l'heure de fin (message du serveur)
export function PageLien() {
  const { lien } = useParams()
  const [page, setPage] = useState(null)
  const [erreur, setErreur] = useState(null)
  useEffect(() => { lienApprenant(lien).then(setPage).catch(setErreur) }, [lien])
  const etape = page?.etape === 'SIGNER'
    ? <Signer page={page} signer={(s) => signerParLien(lien, s)} onSigne={setPage} lien />
    : <Terminee page={page} />
  return <Telephone page={page} erreur={erreur} etape={etape} chargement="Vérification du lien…" />
}
