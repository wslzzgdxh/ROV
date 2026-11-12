export function getViewports(width, height, triple = false) {
  if (!triple) return [{ x: 0, y: 0, width, height, view: null }];
  const vertical = width < 680;
  const names = ['front', 'top', 'right'];
  return names.map((view, index) => {
    const left = vertical ? 0 : Math.round((width * index) / 3);
    const top = vertical ? Math.round((height * index) / 3) : 0;
    const right = vertical ? width : Math.round((width * (index + 1)) / 3);
    const bottom = vertical ? Math.round((height * (index + 1)) / 3) : height;
    return {
      x: left + 12,
      y: height - bottom + 16,
      width: Math.max(1, right - left - 24),
      height: Math.max(1, bottom - top - 64),
      view,
    };
  });
}

export function projectionSize(size, view) {
  if (view === 'top' || view === 'bottom') return { width: size.x, height: size.z };
  if (view === 'right') return { width: size.z, height: size.y };
  return { width: size.x, height: size.y };
}

export function sharedWorldUnitsPerPixel(size, viewports, fill = 0.82) {
  return Math.max(...viewports.map((rect) => {
    const extent = projectionSize(size, rect.view);
    return Math.max(extent.width / rect.width, extent.height / rect.height) / fill;
  }));
}

// All comparison cells share one camera and one world-to-pixel scale.
export function getWorkbenchViewports(width, height, view = 'perspective', display = 'compare') {
  const sources = display === 'compare' ? ['original', 'rebuilt'] : [display];
  const views = view === 'triple' ? ['front', 'top', 'right'] : [view];
  const narrow = width < 680;
  const compare = sources.length === 2;
  const triple = views.length === 3;
  const columns = triple ? (narrow ? sources.length : 3) : (compare && !narrow ? 2 : 1);
  const rows = triple ? (narrow ? 3 : sources.length) : (compare && narrow ? 2 : 1);
  return sources.flatMap((source, sourceIndex) => views.map((name, viewIndex) => {
    const column = triple ? (narrow ? sourceIndex : viewIndex) : (narrow ? 0 : sourceIndex);
    const row = triple ? (narrow ? viewIndex : sourceIndex) : (narrow ? sourceIndex : 0);
    const left = Math.round(width * column / columns);
    const right = Math.round(width * (column + 1) / columns);
    const top = Math.round(height * row / rows);
    const bottom = Math.round(height * (row + 1) / rows);
    const inset = compare || triple ? 10 : 0;
    const header = triple ? 42 : compare ? 65 : 0;
    return { source, view: name, cellLeft: left, cellTop: top, cellWidth: right - left, cellHeight: bottom - top,
      x: left + inset, y: height - bottom + inset,
      width: Math.max(1, right - left - inset * 2), height: Math.max(1, bottom - top - header - inset) };
  }));
}
