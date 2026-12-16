import { useState } from 'react'
import Icone from '../components/Icone'
import { calendrierApercu, indicateursApercu, informationsApercu, lieuApercu } from './regleFiche'

// SCRUM-231 (maquette L3) : onglet « Aperçu » de la fiche session, ouvert par défaut, en lecture seule (aucun bouton
// d'action). Carte « Où en est la session ? » (trois pastilles chiffrées, barre de remplissage, calendrier décoratif),
// puis le bloc « Informations », repliable et ouvert par défaut. Ni formateur, ni « Documents générés » ; la durée
// n'apparaît que dans sa pastille.

// Couleur du dégradé de chaque cellule du bloc Informations (maquette L3)
const TEINTES_INFOS = { formation: 'emeraude', dates: 'vert', modalite: 'bleu', lieu: 'violet', entreprises: 'orange' }

function PetitTitre({ children }) {
  return <span className="fs-petit-titre">{children}</span>
}

function Pastille({ teinte, icone, valeur, libelle }) {
  return (
    <div className="fa-pastille">
      <span className={`fa-tuile fa-tuile-ronde fa-${teinte}`} aria-hidden="true"><Icone nom={icone} taille={16} /></span>
      <b>{valeur}</b><span>{libelle}</span>
    </div>
  )
}

function Calendrier({ session }) {
  const { entete, cases, plus } = calendrierApercu(session)
  return (
    <div className="fa-calendrier" aria-hidden="true">
      <div className="fa-calendrier-tete">{entete}</div>
      <div className="fa-calendrier-jours">
        {cases.map((c) => <span key={c.date}>{c.jour}<b>{c.numero}</b><i /></span>)}
        {plus > 0 && <span className="fa-calendrier-plus"><b>+{plus}</b></span>}
      </div>
    </div>
  )
}

// Lieu : l'adresse (présentiel, mixte) et le lien de la classe virtuelle, ouvert dans un nouvel onglet (distanciel, mixte)
function Lieu({ session }) {
  const { adresse, lien } = lieuApercu(session)
  if (!adresse && !lien) return '—'
  return (
    <>
      {adresse}
      {adresse && lien && ' · '}
      {lien && <a href={lien} target="_blank" rel="noopener noreferrer">{lien}</a>}
    </>
  )
}

export function OngletApercu({ session }) {
  const k = indicateursApercu(session)
  const [ouvert, setOuvert] = useState(true) // bloc Informations ouvert par défaut
  return (
    <div className="fa-apercu">
      <section className="fa-resume" aria-label="Où en est la session">
        <div className="fa-resume-texte">
          <PetitTitre>Aperçu</PetitTitre>
          <h2 className="fa-titre">Où en est la session ?</h2>
          <p className="fa-sous-titre">Remplissage et volume horaire en un coup d’œil.</p>
          <div className="fa-pastilles">
            <Pastille teinte="vert" icone="apprenants" valeur={k.inscrits} libelle="inscrits" />
            <Pastille teinte="bleu" icone="siege" valeur={k.restantes} libelle={k.libelleRestantes} />
            <Pastille teinte="violet" icone="clock" valeur={k.duree} libelle={k.surJours} />
          </div>
          {k.remplissage !== null && (
            <div className="fa-remplissage">
              <span className="fa-barre" role="img" aria-label={`${session.nombre_apprenants} inscrits sur ${session.nombre_places} places`}>
                <span style={{ width: `${k.remplissage}%` }} />
              </span>
              <span className="fa-pourcentage">{k.remplissage} % rempli</span>
            </div>
          )}
        </div>
        <Calendrier session={session} />
      </section>
      <section className={`fa-infos${ouvert ? ' ouvert' : ''}`}>
        {/* En-tête cliquable (souris, Entrée, Espace) : replie ou déplie le bloc */}
        <h2 className="fa-infos-h2">
          <button type="button" className="fa-infos-tete" aria-expanded={ouvert} aria-controls="fa-infos-contenu" onClick={() => setOuvert(!ouvert)}>
            <span className="fa-infos-textes">
              <PetitTitre>Informations</PetitTitre>
              <span className="fa-titre">Les détails de la session</span>
              <span className="fa-sous-titre">Formation, dates, modalité, lieu et entreprises.</span>
            </span>
            <span className="fa-chev" aria-hidden="true"><Icone nom="chev" taille={15} epaisseur={2.4} /></span>
          </button>
        </h2>
        <dl className="fa-grille" id="fa-infos-contenu" hidden={!ouvert}>
          {informationsApercu(session).map(({ cle, icone, titre, valeur }) => (
            <div key={cle} className={`fa-info fa-info-${cle}`}>
              <span className={`fa-tuile fa-${TEINTES_INFOS[cle]}`} aria-hidden="true"><Icone nom={icone} taille={15} /></span>
              <span><dt>{titre}</dt><dd>{cle === 'lieu' ? <Lieu session={session} /> : valeur}</dd></span>
            </div>
          ))}
        </dl>
      </section>
    </div>
  )
}
