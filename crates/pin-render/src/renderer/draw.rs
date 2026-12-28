//! 绘制：窗口表面与离屏读回。

use super::*;

impl Renderer {
    /// 由平台层给的窗口目标建上屏面（预乘 alpha）。
    ///
    /// # Safety
    /// `target` 指向的平台对象（窗口、DComp visual、CAMetalLayer、wl_surface）要活得比返回的
    /// Surface 久。
    #[allow(unsafe_code)]
    pub unsafe fn surface(&self, target: wgpu::SurfaceTargetUnsafe) -> Result<Surface, Error> {
        // SAFETY: 调用方保证目标在 Surface 存活期间有效（见上）。
        let surface = unsafe { self.instance.create_surface_unsafe(target) }
            .map_err(|e| Error::Surface(e.to_string()))?;
        let caps = surface.get_capabilities(&self.adapter);
        if !caps
            .alpha_modes
            .contains(&wgpu::CompositeAlphaMode::PreMultiplied)
        {
            return Err(Error::Surface(format!(
                "不支持预乘 alpha：{:?}",
                caps.alpha_modes
            )));
        }
        let format = [
            wgpu::TextureFormat::Bgra8Unorm,
            wgpu::TextureFormat::Rgba8Unorm,
        ]
        .into_iter()
        .find(|f| caps.formats.contains(f))
        .ok_or_else(|| Error::Surface(format!("没有 8 位输出格式：{:?}", caps.formats)))?;
        Ok(Surface {
            generation: self.generation,
            surface,
            config: wgpu::SurfaceConfiguration {
                usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
                format,
                color_space: Default::default(),
                width: 1,
                height: 1,
                // 交换链只排一帧：拖动时画面不落后于窗口位置。
                present_mode: wgpu::PresentMode::Fifo,
                desired_maximum_frame_latency: 1,
                alpha_mode: wgpu::CompositeAlphaMode::PreMultiplied,
                view_formats: vec![],
            },
            configured: false,
            cache: DrawCache::new(&self.device),
        })
    }

    /// 把钉图画进窗口槽并 Present。窗口尺寸变了先改交换链。
    pub fn draw(
        &self,
        surface: &mut Surface,
        image: &Image,
        draw: &Draw<'_>,
        lut: &Lut,
    ) -> Result<(), Error> {
        if surface.generation != self.generation {
            return Err(Error::Stale);
        }
        let (key, packed) = self.validate_and_pack(image, draw, lut)?;
        let (width, height) = (draw.window.width.max(1), draw.window.height.max(1));
        if !surface.configured || surface.config.width != width || surface.config.height != height {
            surface.config.width = width;
            surface.config.height = height;
            surface.surface.configure(&self.device, &surface.config);
            surface.configured = true;
        }
        let frame = match surface.surface.get_current_texture() {
            wgpu::CurrentSurfaceTexture::Success(f)
            | wgpu::CurrentSurfaceTexture::Suboptimal(f) => f,
            wgpu::CurrentSurfaceTexture::Outdated | wgpu::CurrentSurfaceTexture::Lost => {
                // 交换链过期（例如窗口刚被平台层改过）：重新配置后再取一次。
                surface.surface.configure(&self.device, &surface.config);
                match surface.surface.get_current_texture() {
                    wgpu::CurrentSurfaceTexture::Success(f)
                    | wgpu::CurrentSurfaceTexture::Suboptimal(f) => f,
                    other => return Err(self.surface_error(other)),
                }
            }
            other => return Err(self.surface_error(other)),
        };
        let target = frame.texture.create_view(&Default::default());
        self.guarded(|| {
            let bind = self.ensure_bind_group(&mut surface.cache, key, &packed, image, draw, lut);
            self.render(
                &target,
                surface.config.format,
                bind,
                scissor(&packed, width, height),
            );
        })?;
        self.queue.present(frame);
        Ok(())
    }

    fn surface_error(&self, state: wgpu::CurrentSurfaceTexture) -> Error {
        if self.is_lost() {
            Error::DeviceLost
        } else {
            Error::Surface(format!("取不到后台缓冲：{state:?}"))
        }
    }

    /// 离屏画一帧并读回（测试与门槛实验用）。尺寸是 `draw.window` 的尺寸，结果与窗口里的画面相同：
    /// 预乘 alpha、显示器编码。
    pub fn render_offscreen(
        &self,
        image: &Image,
        draw: &Draw<'_>,
        lut: &Lut,
    ) -> Result<RgbaImage, Error> {
        let (key, packed) = self.validate_and_pack(image, draw, lut)?;
        let (width, height) = (draw.window.width.max(1), draw.window.height.max(1));
        let row = (width * 4).div_ceil(wgpu::COPY_BYTES_PER_ROW_ALIGNMENT)
            * wgpu::COPY_BYTES_PER_ROW_ALIGNMENT;
        let buffer = self.guarded(|| {
            let texture = self.device.create_texture(&wgpu::TextureDescriptor {
                label: Some("pin offscreen"),
                size: wgpu::Extent3d {
                    width,
                    height,
                    depth_or_array_layers: 1,
                },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: OFFSCREEN_FORMAT,
                usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
                view_formats: &[],
            });
            {
                let mut cache = self
                    .offscreen_cache
                    .lock()
                    .unwrap_or_else(|e| e.into_inner());
                let bind = self.ensure_bind_group(&mut cache, key, &packed, image, draw, lut);
                self.render(
                    &texture.create_view(&Default::default()),
                    OFFSCREEN_FORMAT,
                    bind,
                    scissor(&packed, width, height),
                );
            }
            let buffer = self.device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("pin readback"),
                size: u64::from(row) * u64::from(height),
                usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
                mapped_at_creation: false,
            });
            let mut encoder = self.device.create_command_encoder(&Default::default());
            encoder.copy_texture_to_buffer(
                texture.as_image_copy(),
                wgpu::TexelCopyBufferInfo {
                    buffer: &buffer,
                    layout: wgpu::TexelCopyBufferLayout {
                        offset: 0,
                        bytes_per_row: Some(row),
                        rows_per_image: Some(height),
                    },
                },
                wgpu::Extent3d {
                    width,
                    height,
                    depth_or_array_layers: 1,
                },
            );
            self.queue.submit([encoder.finish()]);
            buffer
        })?;
        let (tx, rx) = std::sync::mpsc::channel();
        buffer
            .slice(..)
            .map_async(wgpu::MapMode::Read, move |r| drop(tx.send(r)));
        self.wait_idle();
        match rx.try_recv() {
            Ok(Ok(())) => {}
            _ if self.is_lost() => return Err(Error::DeviceLost),
            Ok(Err(e)) => return Err(Error::Gpu(format!("读回失败：{e}"))),
            Err(_) => return Err(Error::Gpu("读回没有完成".into())),
        }
        let mapped = buffer
            .slice(..)
            .get_mapped_range()
            .map_err(|e| Error::Gpu(format!("读回失败：{e}")))?;
        let mut data = Vec::with_capacity(width as usize * height as usize * 4);
        for y in 0..height as usize {
            let start = y * row as usize;
            data.extend_from_slice(&mapped[start..start + width as usize * 4]);
        }
        drop(mapped);
        buffer.unmap();
        Ok(RgbaImage {
            width,
            height,
            data,
        })
    }

    /// 核对句柄、打包统一变量，返回绑定键与 uniform 数据。
    fn validate_and_pack(
        &self,
        image: &Image,
        draw: &Draw<'_>,
        lut: &Lut,
    ) -> Result<(BindKey, PinUniform), Error> {
        let overlay = draw.overlay.map(|(o, _)| o);
        let ui = draw.ui_lut.unwrap_or(lut);
        if image.generation != self.generation
            || lut.generation != self.generation
            || ui.generation != self.generation
            || overlay.is_some_and(|o| o.generation != self.generation)
        {
            return Err(Error::Stale);
        }
        if self.is_lost() {
            return Err(Error::DeviceLost);
        }
        let key = BindKey {
            image: image.id,
            lut: lut.id,
            ui_lut: ui.id,
            overlay: overlay.map(|o| o.id),
        };
        let packed = uniform::pack(
            draw,
            Source {
                width: image.width,
                height: image.height,
                levels: image.levels,
            },
            overlay.map(|o| (o.width, o.height)),
            lut.bits | ui.bits << uniform::UI_SHIFT,
        );
        Ok((key, packed))
    }

    /// 写入最新的 Uniform 变量，并在资源句柄变化时重建 BindGroup。
    fn ensure_bind_group<'a>(
        &self,
        cache: &'a mut DrawCache,
        key: BindKey,
        packed: &PinUniform,
        image: &Image,
        draw: &Draw<'_>,
        lut: &Lut,
    ) -> &'a wgpu::BindGroup {
        self.queue
            .write_buffer(&cache.uniform, 0, bytemuck::bytes_of(packed));
        let hit = cache.bound.as_ref().is_some_and(|(k, _)| *k == key);
        if !hit {
            let overlay = draw.overlay.map(|(o, _)| o);
            let ui = draw.ui_lut.unwrap_or(lut);
            let (clut, curve) = self.tables(lut);
            let (ui_clut, ui_curve) = self.tables(ui);
            let view = |binding, view| wgpu::BindGroupEntry {
                binding,
                resource: wgpu::BindingResource::TextureView(view),
            };
            let group = self.device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("pin"),
                layout: &self.pin_layout,
                entries: &[
                    wgpu::BindGroupEntry {
                        binding: 0,
                        resource: cache.uniform.as_entire_binding(),
                    },
                    view(1, &image.view),
                    view(2, clut),
                    view(3, curve),
                    view(4, overlay.map_or(&self.empty_overlay, |o| &o.view)),
                    view(5, ui_clut),
                    view(6, ui_curve),
                ],
            });
            cache.bound = Some((key, group));
            cache.rebuilds += 1;
        }
        &cache.bound.as_ref().expect("bind group populated").1
    }

    /// 查找表的两张纹理；恒等时绑空纹理（着色器不读）。
    fn tables<'a>(&'a self, lut: &'a Lut) -> (&'a wgpu::TextureView, &'a wgpu::TextureView) {
        match &lut.tables {
            Some((clut, curve)) => (clut, curve),
            None => (&self.empty_lut, &self.empty_curve),
        }
    }

    fn render(
        &self,
        target: &wgpu::TextureView,
        format: wgpu::TextureFormat,
        bind: &wgpu::BindGroup,
        bounds: Option<[u32; 4]>,
    ) {
        let pipeline = {
            let mut pipelines = self.pin_pipelines.lock().unwrap_or_else(|e| e.into_inner());
            match pipelines.iter().find(|(f, _)| *f == format) {
                Some((_, p)) => p.clone(),
                None => {
                    let p = pipeline(&self.device, &self.pin_layout, &self.pin_shader, format);
                    pipelines.push((format, p.clone()));
                    p
                }
            }
        };
        let mut encoder = self.device.create_command_encoder(&Default::default());
        {
            let mut pass = begin(&mut encoder, target);
            // Always clear the entire gesture envelope, even on an empty intersection.
            if let Some([x, y, w, h]) = bounds {
                pass.set_scissor_rect(x, y, w, h);
                pass.set_pipeline(&pipeline);
                pass.set_bind_group(0, bind, &[]);
                pass.draw(0..3, 0..1);
            }
        }
        self.queue.submit([encoder.finish()]);
    }
}

// pin.wgsl: the wider shadow has sigma = 0.3125 edge and drops by 0.25 edge.
// Two edges cover the hit halo and >5 sigma, well below half an 8-bit step.
fn scissor(pin: &PinUniform, width: u32, height: u32) -> Option<[u32; 4]> {
    let pad = (2.0 * pin.shape[0]).max(pin.shape[1]);
    let axis = |i: usize, limit: u32| {
        let mut lo = pin.content[i] - pad;
        let mut hi = pin.content[i] + pin.content[i + 2] + pad;
        if pin.overlay[2] > 0.0 {
            lo = lo.min(pin.overlay[i]);
            hi = hi.max(pin.overlay[i] + pin.overlay[i + 2]);
        }
        let start = ((lo - pin.misc[i]).floor() as u32).min(limit);
        let end = ((hi - pin.misc[i]).ceil() as u32).min(limit);
        (start, end.saturating_sub(start))
    };
    let (x, w) = axis(0, width);
    let (y, h) = axis(1, height);
    (w > 0 && h > 0).then_some([x, y, w, h])
}

#[test]
fn scissor_rounds_out_and_clips_to_the_envelope() {
    use bytemuck::Zeroable;
    let mut p = PinUniform::zeroed();
    p.misc = [-100.0, -50.0, 1.0, 0.0];
    p.content = [-80.5, -24.25, 40.0, 24.0];
    p.shape[0] = 4.0;
    assert_eq!(scissor(&p, 800, 600), Some([11, 17, 57, 41]));
    p.overlay = [-105.0, -60.0, 10.0, 20.0];
    assert_eq!(scissor(&p, 800, 600), Some([0, 0, 68, 58]));
    p.overlay = [0.0; 4];
    p.content[0] = 710.0;
    assert_eq!(scissor(&p, 800, 600), None);
}
