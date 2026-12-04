/* Le lecteur et la capture projettent le même dessin dans leur rectangle image. */
window.KinballVideoAnnotations = (() => {
  const version = 2;
  const strokeRatio = .007;
  const clamp = value => Math.max(0, Math.min(1, value));

  function imageRect(width, height, intrinsicWidth, intrinsicHeight, fit, position) {
    if (!(width > 0 && height > 0 && intrinsicWidth > 0 && intrinsicHeight > 0)) return null;
    const contain = Math.min(width / intrinsicWidth, height / intrinsicHeight);
    const scale = fit === 'cover' ? Math.max(width / intrinsicWidth, height / intrinsicHeight)
      : fit === 'none' ? 1 : fit === 'scale-down' ? Math.min(1, contain) : contain;
    const imageWidth = fit === 'fill' ? width : intrinsicWidth * scale;
    const imageHeight = fit === 'fill' ? height : intrinsicHeight * scale;
    // Le CSS du lecteur fixe deux positions en pourcentage.
    const [x = '50%', y = '50%'] = position.split(/\s+/);
    const offset = (space, value) => value.endsWith('%') ? space * parseFloat(value) / 100 : parseFloat(value) || 0;
    return {
      left: offset(width - imageWidth, x),
      top: offset(height - imageHeight, y),
      width: imageWidth,
      height: imageHeight
    };
  }

  function point(bounds, clientX, clientY, clampToImage = false) {
    if (!bounds.width || !bounds.height) return null;
    const x = (clientX - bounds.left) / bounds.width;
    const y = (clientY - bounds.top) / bounds.height;
    if (!clampToImage && (x < 0 || x > 1 || y < 0 || y > 1)) return null;
    return {x: clamp(x), y: clamp(y)};
  }

  function drawShape(ctx, shape, width, height, legacy = false) {
    const {tool, points = []} = shape;
    const size = Math.min(width, height);
    const stroke = legacy ? shape.width || 4 : strokeRatio * size;
    ctx.save();
    ctx.strokeStyle = ctx.fillStyle = shape.color || '#ff4d4f';
    ctx.lineWidth = stroke;
    ctx.lineCap = ctx.lineJoin = 'round';
    if (tool === 'pen' && points.length > 1) {
      ctx.beginPath();
      ctx.moveTo(points[0].x * width, points[0].y * height);
      for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x * width, points[i].y * height);
      ctx.stroke();
    } else if (tool === 'line' || tool === 'arrow' || tool === 'circle') {
      const x1 = shape.x1 * width, y1 = shape.y1 * height;
      const x2 = shape.x2 * width, y2 = shape.y2 * height;
      ctx.beginPath();
      if (tool === 'circle') {
        const minRadius = legacy ? 1 : size * .001;
        ctx.ellipse((x1 + x2) / 2, (y1 + y2) / 2,
          Math.max(Math.abs(x2 - x1) / 2, minRadius), Math.max(Math.abs(y2 - y1) / 2, minRadius), 0, 0, 2 * Math.PI);
      } else {
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
      }
      ctx.stroke();
      if (tool === 'arrow') {
        const angle = Math.atan2(y2 - y1, x2 - x1);
        const head = legacy ? Math.max(12, stroke * 3) : stroke * 3;
        ctx.beginPath();
        ctx.moveTo(x2, y2);
        ctx.lineTo(x2 - head * Math.cos(angle - Math.PI / 6), y2 - head * Math.sin(angle - Math.PI / 6));
        ctx.lineTo(x2 - head * Math.cos(angle + Math.PI / 6), y2 - head * Math.sin(angle + Math.PI / 6));
        ctx.closePath();
        ctx.fill();
      }
    }
    ctx.restore();
  }

  const isImageDrawing = data => data?.version === version && Array.isArray(data.shapes);
  return {imageRect, point, drawShape, isImageDrawing, encode: shapes => ({version, shapes})};
})();
