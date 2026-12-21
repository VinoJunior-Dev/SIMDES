"use client";

import { useEffect } from "react";
import L from "leaflet";
import { MapContainer, TileLayer, useMap } from "react-leaflet";
import type { Person } from "@/lib/types";

const center: [number, number] = [-6.9147, 107.6098];
const colors = ["#168b65", "#d6963f", "#578dc1", "#c87581"];

function ResidentMarkers({ people, compact }: { people: Person[]; compact: boolean }) {
  const map = useMap();

  useEffect(() => {
    const layer = L.layerGroup().addTo(map);
    const renderer = L.canvas({ padding: 0.35 });

    people.forEach((person, index) => {
      if (!Number.isFinite(person.lat) || !Number.isFinite(person.lng)) return;
      if (person.lat < -90 || person.lat > 90 || person.lng < -180 || person.lng > 180) return;

      const marker = L.circleMarker([person.lat, person.lng], {
        renderer,
        radius: compact ? 7 : 9,
        color: "white",
        weight: 2,
        fillColor: colors[index % colors.length],
        fillOpacity: 0.95,
      });
      const popup = document.createElement("div");
      const name = document.createElement("b");
      name.textContent = person.name;
      const detail = document.createElement("span");
      const location = person.status === "Aset" ? person.rt : person.rt.startsWith("RT") ? person.rt : `RT ${person.rt}`;
      detail.textContent = `${location} | ${person.job}`;
      popup.append(name, document.createElement("br"), detail);
      marker.bindPopup(popup).addTo(layer);
    });

    return () => {
      layer.remove();
    };
  }, [map, people, compact]);

  return null;
}

export default function ResidentMap({ people, compact = false }: { people: Person[]; compact?: boolean }) {
  return <MapContainer center={center} zoom={compact ? 15 : 14} scrollWheelZoom={false} className={compact ? "leaflet-map compact-map" : "leaflet-map"}>
    <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
    <ResidentMarkers people={people} compact={compact} />
  </MapContainer>;
}
