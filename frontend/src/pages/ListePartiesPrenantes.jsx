import { useEffect, useRef, useState } from 'react'
import {
  classeBulle, libelleStatut, telephoneFr, texteSessions, VIDE,
} from '../apprenants/apprenants'
import ErreurChargement from '../components/ErreurChargement'
import { EnTetePage } from '../components/EnTetePage'
import SupprimerApprenant from '../apprenants/SupprimerApprenant'
import { BoutonsLigne } from '../components/BoutonsLigne'
import OngletEntreprises from '../entreprises/OngletEntreprises'
import { TitreACompleter } from '../formateurs/FenetreTitreFormateur'
import { messageFichiersNonEnregistres, sansTitre } from '../formateurs/formateurs'
import '../formateurs/formateurs.css'
import Icone from '../components/Icone'
import { PanneauPartiePrenante } from '../sessions/PartiesPrenantes'
import { initiales, listerApprenants, listerFormateurs } from '../sessions/serviceApi'
import '../apprenants/apprenants.css'
import '../sessions/sessions.css'

const ONGLETS = [
  { cle: 'apprenants', titre: 'Apprenants' }, // SCRUM-112
  { cle: 'formateurs', titre: 'Formateurs' }, // SCRUM-119
  { cle: 'entreprises', titre: 'Entreprises clientes' }, // SCRUM-120
]
const DELAI_RECHERCHE = 250 // ms : la liste se met à jour quand on arrête de taper

// Page « Parties prenantes » (SCRUM-209, onglets et apprenants : SCRUM-112, formateurs : SCRUM-119, entreprises clientes : SCRUM-120) : seulement les personnes du centre.
function ListePartiesPrenantes() {
  const [onglet, setOnglet] = useState('apprenants')
  const [total, setTotal] = useState(null) // nombre d'apprenants du centre (onglet), sans la recherche
  return (
    <div className="wrap app-page">
      {/* Harmonisation sur Sessions : titre dans la barre du haut, la phrase reste en haut de la page */}
      <EnTetePage titre="Parties prenantes" />
      <p className="sub page-sous-titre">Les apprenants, formateurs et entreprises clientes de votre organisme.</p>
      <div className="app-onglets" role="tablist" aria-label="Parties prenantes">
        {ONGLETS.map(({ cle, titre }) => (
          <button type="button" role="tab" key={cle} id={`onglet-${cle}`} aria-selected={onglet === cle} aria-controls={`panneau-${cle}`}
                  className={`app-onglet${onglet === cle ? ' actif' : ''}`} onClick={() => setOnglet(cle)}>
            {titre}
            {cle === 'apprenants' && total !== null && <span className="app-onglet-nombre">{total}</span>}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`panneau-${onglet}`} aria-labelledby={`onglet-${onglet}`}>
        {onglet === 'apprenants' && <Apprenants total={total} onTotal={setTotal} />}
        {onglet === 'formateurs' && <Formateurs />}
        {onglet === 'entreprises' && <OngletEntreprises />}
      </div>
    </div>
  )
}

// Onglet Apprenants : carte « Apprenants · N » (N : tous les apprenants du centre, même pendant une recherche), « + Nouvel apprenant », recherche et une ligne par apprenant
function Apprenants({ total, onTotal }) {
  const [apprenants, setApprenants] = useState(null)
  const [erreur, setErreur] = useState(null)
  const [recherche, setRecherche] = useState('')
  const [panneau, setPanneau] = useState(false)
  const [nouveau, setNouveau] = useState(null) // identifiant de l'apprenant qui vient d'être ajouté
  const [modifie, setModifie] = useState(null) // SCRUM-295 : apprenant ouvert en modification
  const [aSupprimer, setASupprimer] = useState(null) // SCRUM-295 : apprenant dont on demande la suppression
  const derniere = useRef(0) // ignore les réponses d'une recherche déjà remplacée

  const charger = (texte) => {
    const numero = ++derniere.current
    return listerApprenants(texte)
      .then((liste) => {
        if (numero !== derniere.current) return
        setApprenants(liste)
        setErreur(null)
        if (!texte.trim()) onTotal(liste.length)
      })
      .catch((e) => { if (numero === derniere.current) setErreur(e) })
  }

  useEffect(() => {
    const minuteur = setTimeout(() => { void charger(recherche) }, recherche ? DELAI_RECHERCHE : 0)
    return () => clearTimeout(minuteur)
  }, [recherche]) // eslint-disable-line react-hooks/exhaustive-deps

  // L'apprenant ajouté apparaît en tête de liste, mis en évidence (la recherche est vidée pour le montrer)
  const cree = (a) => {
    setPanneau(false)
    setNouveau(a.id)
    if (recherche) setRecherche('')
    else void charger('')
  }
  // SCRUM-295 : la ligne modifiée est mise à jour sur place (nombre de sessions gardé) ; la ligne supprimée disparaît
  const enregistre = (maj) => {
    setModifie(null)
    setApprenants((liste) => liste.map((a) => (a.id === maj.id ? { ...a, ...maj, nombre_sessions: a.nombre_sessions } : a)))
  }
  const supprime = () => {
    const id = aSupprimer.id
    setASupprimer(null)
    setApprenants((liste) => liste.filter((a) => a.id !== id))
    if (total !== null) onTotal(total - 1)
  }
  const lignes = apprenants && nouveau !== null
    ? [...apprenants.filter((a) => a.id === nouveau), ...apprenants.filter((a) => a.id !== nouveau)]
    : apprenants

  return (
    <section className="app-carte" aria-labelledby="app-liste-titre">
      <div className="app-carte-tete">
        <h2 id="app-liste-titre">Apprenants{total !== null && <span className="app-nombre"> · {total}</span>}</h2>
        <button type="button" className="app-btn app-btn-principal" onClick={() => setPanneau(true)}>+ Nouvel apprenant</button>
      </div>
      <input type="search" className="app-inp app-recherche" aria-label="Rechercher un apprenant"
             placeholder="Rechercher par nom, e-mail ou entreprise" value={recherche} onChange={(e) => setRecherche(e.target.value)} />
      {panneau && <PanneauPartiePrenante type="apprenant" onFermer={() => setPanneau(false)} onCree={cree} />}
      {modifie && <PanneauPartiePrenante type="apprenant" partie={modifie} onFermer={() => setModifie(null)} onCree={enregistre} />}
      {aSupprimer && <SupprimerApprenant apprenant={aSupprimer} onAnnuler={() => setASupprimer(null)} onSupprime={supprime} />}

      {apprenants === null && (erreur ? <ErreurChargement erreur={erreur} /> : <p className="chargement">Chargement des apprenants…</p>)}
      {apprenants?.length === 0 && (recherche.trim()
        ? <p className="app-vide-texte">Aucun apprenant ne correspond à votre recherche.</p>
        : (
          <div className="app-vide">
            <h3>Aucun apprenant pour le moment</h3>
            <p>Ajoutez votre premier apprenant avec « + Nouvel apprenant ».</p>
          </div>
        ))}
      {lignes?.length > 0 && (
        <ul className="app-liste" aria-label="Apprenants">
          {lignes.map((a) => (
            <li key={a.id} className={`app-ligne app-ligne-actions${a.id === nouveau ? ' app-ligne-nouvelle' : ''}`}
                aria-current={a.id === nouveau ? 'true' : undefined}>
              <span className={classeBulle(a.id)} aria-hidden="true">{initiales(a)}</span>
              <span className="app-col-nom"><b>{a.prenom} {a.nom}</b><small>{a.email}</small></span>
              <span className="app-col">{telephoneFr(a.telephone) || VIDE}</span>
              <span className="app-col">{a.statut ? <span className="app-pastille app-pastille-verte">{libelleStatut(a.statut)}</span> : VIDE}</span>
              <span className="app-col-nom">
                <b>{a.entreprise || VIDE}</b>
                {(a.entreprise || a.poste) && <small>{a.poste || VIDE}</small>}
              </span>
              {/* SCRUM-295 : plus de « Présences » ; « Modifier » et « Supprimer » */}
              <span className="app-col app-sessions">{texteSessions(a.nombre_sessions)}</span>
              <BoutonsLigne nom={`${a.prenom} ${a.nom}`} onModifier={() => setModifie(a)} onSupprimer={() => setASupprimer(a)} />
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

// Onglet Formateurs (SCRUM-119) : carte « Formateurs · N » (N : tous les formateurs du centre), « + Nouveau formateur »,
// recherche par nom ou e-mail et une ligne par formateur (bulle, prénom et nom, e-mail, nombre de sessions) ;
// SCRUM-298 : titre ou qualité sous l'e-mail, sinon « Titre à compléter » et « Compléter »
function Formateurs() {
  const [formateurs, setFormateurs] = useState(null)
  const [total, setTotal] = useState(null)
  const [erreur, setErreur] = useState(null)
  const [recherche, setRecherche] = useState('')
  const [panneau, setPanneau] = useState(false)
  const [nouveau, setNouveau] = useState(null) // identifiant du formateur qui vient d'être ajouté
  const [alerte, setAlerte] = useState(null) // fichiers non enregistrés après la création
  const [modifie, setModifie] = useState(null) // SCRUM-295 : formateur ouvert en modification
  const derniere = useRef(0) // ignore les réponses d'une recherche déjà remplacée

  const charger = (texte) => {
    const numero = ++derniere.current
    return listerFormateurs(texte)
      .then((liste) => {
        if (numero !== derniere.current) return
        setFormateurs(liste)
        setErreur(null)
        if (!texte.trim()) setTotal(liste.length)
      })
      .catch((e) => { if (numero === derniere.current) setErreur(e) })
  }

  useEffect(() => {
    const minuteur = setTimeout(() => { void charger(recherche) }, recherche ? DELAI_RECHERCHE : 0)
    return () => clearTimeout(minuteur)
  }, [recherche]) // eslint-disable-line react-hooks/exhaustive-deps

  // Le formateur ajouté apparaît en tête de liste, mis en évidence (la recherche est vidée pour le montrer)
  const cree = (f, nonEnregistres = []) => {
    setPanneau(false)
    setNouveau(f.id)
    setAlerte(nonEnregistres.length ? messageFichiersNonEnregistres(f, nonEnregistres) : null)
    if (recherche) setRecherche('')
    else void charger('')
  }
  // SCRUM-298 (RG4) : le titre complété remplace la ligne du formateur
  const remplacer = (maj) => setFormateurs((liste) => liste.map((f) => (f.id === maj.id ? { ...f, ...maj } : f)))
  // SCRUM-295 : formateur modifié : sa ligne est mise à jour (nombre de sessions gardé)
  const enregistre = (maj, nonEnregistres = []) => {
    setModifie(null)
    setAlerte(nonEnregistres.length ? messageFichiersNonEnregistres(maj, nonEnregistres).replace('a été créé', 'a été modifié') : null)
    setFormateurs((liste) => liste.map((f) => (f.id === maj.id ? { ...f, ...maj, nombre_sessions: f.nombre_sessions } : f)))
  }
  const lignes = formateurs && nouveau !== null
    ? [...formateurs.filter((f) => f.id === nouveau), ...formateurs.filter((f) => f.id !== nouveau)]
    : formateurs

  return (
    <>
      {alerte && (
        <div className="app-bandeau-alerte" role="alert">
          <span>{alerte}</span>
          <button type="button" aria-label="Fermer le message" onClick={() => setAlerte(null)}><Icone nom="x" taille={16} /></button>
        </div>
      )}
      <section className="app-carte" aria-labelledby="frm-liste-titre">
        <div className="app-carte-tete">
          <h2 id="frm-liste-titre">Formateurs{total !== null && <span className="app-nombre"> · {total}</span>}</h2>
          <button type="button" className="app-btn app-btn-principal" onClick={() => setPanneau(true)}>+ Nouveau formateur</button>
        </div>
        <input type="search" className="app-inp app-recherche" aria-label="Rechercher un formateur"
               placeholder="Rechercher par nom ou e-mail" value={recherche} onChange={(e) => setRecherche(e.target.value)} />
        {panneau && <PanneauPartiePrenante type="formateur" onFermer={() => setPanneau(false)} onCree={cree} />}
        {modifie && <PanneauPartiePrenante type="formateur" partie={modifie} onFermer={() => setModifie(null)} onCree={enregistre} />}

        {formateurs === null && (erreur ? <ErreurChargement erreur={erreur} /> : <p className="chargement">Chargement des formateurs…</p>)}
        {formateurs?.length === 0 && (recherche.trim()
          ? <p className="app-vide-texte">Aucun formateur ne correspond à votre recherche.</p>
          : (
            <div className="app-vide">
              <h3>Aucun formateur pour le moment</h3>
              <p>Ajoutez votre premier formateur avec « + Nouveau formateur ».</p>
            </div>
          ))}
        {lignes?.length > 0 && (
          <ul className="app-liste" aria-label="Formateurs">
            {lignes.map((f) => (
              <li key={f.id} className={`app-ligne frm-ligne${f.id === nouveau ? ' app-ligne-nouvelle' : ''}`}
                  aria-current={f.id === nouveau ? 'true' : undefined}>
                <span className={classeBulle(f.id)} aria-hidden="true">{initiales(f)}</span>
                <span className="app-col-nom"><b>{f.prenom} {f.nom}</b><small>{f.email}</small>
                  {!sansTitre(f) && <small className="frm-titre" title={f.specialites}>{f.specialites}</small>}</span>
                {/* SCRUM-298 (RG3, RG5) : sans titre, pastille et « Compléter » */}
                <span className="app-col frm-col-titre">{sansTitre(f) && <TitreACompleter formateur={f} onComplete={remplacer} />}</span>
                <span className="app-col app-sessions">{texteSessions(f.nombre_sessions)}</span>
                <BoutonsLigne nom={`${f.prenom} ${f.nom}`} onModifier={() => setModifie(f)} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  )
}

export default ListePartiesPrenantes
