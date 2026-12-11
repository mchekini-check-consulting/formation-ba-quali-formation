import { useState } from 'react'
import Icone from '../components/Icone'
import { indicateursApercu, informationsApercu, lieuApercu } from './regleFiche'

// SCRUM-231 (maquette H1) : onglet « Aperçu » de la fiche session, ouvert par défaut, en lecture seule (aucun bouton
// d'action). Trois cartes blanches (Inscrits, Places restantes, Durée ; plus de carte verte : demande BA du
// 11/12/2026), puis le bloc « Informations », repliable.

function Carte({ titre, icone, children }) {
  return (
    <section className="fa-carte" aria-label={titre}>
      <div className="fa-carte-tete">{titre}<span className="fa-carte-ic" aria-hidden="true"><Icone nom={icone} taille={15} /></span></div>
      {children}
    </section>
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
      <div className="fa-cartes">
        <Carte titre="Inscrits" icone="personne">
          <b>{k.inscrits}</b>
          {k.remplissage !== null && (
            <span className="fa-barre" role="img" aria-label={`${session.nombre_apprenants} inscrits sur ${session.nombre_places} places`}>
              <span style={{ width: `${k.remplissage}%` }} />
            </span>
          )}
        </Carte>
        <Carte titre="Places restantes" icone="siege"><b>{k.restantes}</b><small>{k.surPlaces}</small></Carte>
        <Carte titre="Durée" icone="clock"><b>{k.duree}</b><small>{k.surJours}</small></Carte>
      </div>
      <section className={`fa-infos${ouvert ? ' ouvert' : ''}`}>
        <h2>
          <button type="button" aria-expanded={ouvert} aria-controls="fa-infos-contenu" onClick={() => setOuvert(!ouvert)}>
            Informations<span className="fa-chev" aria-hidden="true"><Icone nom="chev" taille={16} epaisseur={2.4} /></span>
          </button>
        </h2>
        <dl className="fa-grille" id="fa-infos-contenu" hidden={!ouvert}>
          {informationsApercu(session).map(({ cle, icone, titre, valeur }) => (
            <div key={cle} className={`fa-info fa-info-${cle}`}>
              <Icone nom={icone} taille={17} />
              <span><dt>{titre}</dt><dd>{cle === 'lieu' ? <Lieu session={session} /> : valeur}</dd></span>
            </div>
          ))}
        </dl>
      </section>
    </div>
  )
}
