(() => {
  const maps = window.WARDOGS_MAPS;
  const data = window.WARDOGS_OBJECTIVES;
  if (!maps || !data) return;
  const names = {
    Default: '默认战区', Farmland: '农田战区', Lumberyard: '木材厂战区', Church: '教堂战区', River: '河流战区',
    SmallFactory: '小型工厂', WaterTreatment: '水处理厂', Houses: '住宅区',
    Hospital: '医院战区', Bazaar: '集市战区', Hillside: '山坡战区'
  };
  for (const [mapId, configs] of Object.entries(data.maps)) {
    const map = maps[mapId];
    if (!map) continue;
    const factor = 2048 * 100 / map.bounds[2];
    const metric = values => values?.slice(0, 2).map(value => value * factor);
    function addZone(zone, name, weight) {
      const extents = metric(zone?.extents);
      if (!zone?.center?.length || !extents || extents.length !== 2 || !extents.every(value => value > 0)) return;
      const position = zone.center.slice(0, 2).map((axis, index) => (axis * 100 - map.bounds[index]) / map.bounds[2] * 2048);
      if (position.length !== 2 || !position.every(axis => Number.isFinite(axis) && axis >= 0 && axis <= 2048)) return;
      const hotZone = metric(zone.hotZone?.extents);
      const previous = map.control.find(row => Math.hypot(row.position[0] - position[0], row.position[1] - position[1]) < .02 &&
        Math.abs(row.radius - extents[0]) < .02 && Math.abs((row.radiusY ?? row.radius) - extents[1]) < .02);
      const metadata = { radiusY: extents[1], hotZone, sourceBuild: data.sources?.[mapId]?.build ?? data.build };
      if (previous) Object.assign(previous, metadata, weight === 0 ? { weight } : {});
      else map.control.push({ ...metadata, name, position, radius: extents[0], weight });
    }
    for (const config of configs) {
      const name = config.mode === 'Standard' ? '标准控制战区' : config.mode === 'SniperShowdown' ? '狙击对决战区' : config.mode;
      addZone(config.zone, name);
      for (const alternate of config.alternatives || []) {
        const key = alternate.id.split('.').at(-2);
        addZone(alternate.zone, names[key] || key, alternate.weight);
      }
    }
  }
})();
