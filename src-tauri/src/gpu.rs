//! GPU temperature from the AMD Display Library (ADL).
//!
//! Adrenalin reads its Radeon numbers from ADL, and any normal user can call
//! it. The CPU package temperature is not reachable this way: it lives behind
//! the Ryzen Master driver, which denies access to non-admin processes.

#[cfg(windows)]
mod imp {
    use std::ffi::c_void;

    /// ADL_PMLOG_TEMPERATURE_EDGE: the GPU die temperature in °C.
    const SENSOR_EDGE_TEMP: usize = 8;

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct AdapterInfo {
        size: i32,
        adapter_index: i32,
        udid: [u8; 256],
        bus_number: i32,
        device_number: i32,
        function_number: i32,
        vendor_id: i32,
        adapter_name: [u8; 256],
        display_name: [u8; 256],
        present: i32,
        exist: i32,
        driver_path: [u8; 256],
        driver_path_ext: [u8; 256],
        pnp_string: [u8; 256],
        os_display_index: i32,
    }

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct SensorData {
        supported: i32,
        value: i32,
    }

    #[repr(C)]
    struct PmlogData {
        size: i32,
        sensors: [SensorData; 256],
    }

    type AllocFn = unsafe extern "C" fn(i32) -> *mut c_void;
    type CreateFn = unsafe extern "C" fn(AllocFn, i32, *mut *mut c_void) -> i32;
    type DestroyFn = unsafe extern "C" fn(*mut c_void) -> i32;
    type CountFn = unsafe extern "C" fn(*mut c_void, *mut i32) -> i32;
    type InfoFn = unsafe extern "C" fn(*mut c_void, *mut AdapterInfo, i32) -> i32;
    type QueryFn = unsafe extern "C" fn(*mut c_void, i32, *mut PmlogData) -> i32;

    #[link(name = "kernel32")]
    extern "system" {
        fn LoadLibraryW(name: *const u16) -> *mut c_void;
        fn GetProcAddress(module: *mut c_void, name: *const u8) -> *const c_void;
        fn FreeLibrary(module: *mut c_void) -> i32;
        fn GetProcessHeap() -> *mut c_void;
        fn HeapAlloc(heap: *mut c_void, flags: u32, bytes: usize) -> *mut c_void;
    }

    /// ADL allocates through this callback; the process heap keeps the memory
    /// valid for as long as the library wants it.
    unsafe extern "C" fn adl_alloc(size: i32) -> *mut c_void {
        let heap = GetProcessHeap();
        if heap.is_null() || size <= 0 {
            return std::ptr::null_mut();
        }
        HeapAlloc(heap, 0, size as usize)
    }

    unsafe fn resolve<T: Copy>(module: *mut c_void, name: &[u8]) -> Option<T> {
        let proc = GetProcAddress(module, name.as_ptr());
        if proc.is_null() {
            None
        } else {
            Some(std::mem::transmute_copy(&proc))
        }
    }

    pub struct GpuTemp {
        module: *mut c_void,
        ctx: *mut c_void,
        /// Every present adapter, in ADL's order.
        adapters: Vec<i32>,
        destroy: DestroyFn,
        query: QueryFn,
    }

    impl GpuTemp {
        pub fn new() -> Option<Self> {
            let root = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".into());
            let path = format!("{root}\\System32\\atiadlxx.dll");
            let wide: Vec<u16> = path.encode_utf16().chain(std::iter::once(0)).collect();
            unsafe {
                let module = LoadLibraryW(wide.as_ptr());
                if module.is_null() {
                    return None;
                }
                let create: CreateFn = match resolve(module, b"ADL2_Main_Control_Create\0") {
                    Some(f) => f,
                    None => {
                        FreeLibrary(module);
                        return None;
                    }
                };
                let destroy: DestroyFn = match resolve(module, b"ADL2_Main_Control_Destroy\0") {
                    Some(f) => f,
                    None => {
                        FreeLibrary(module);
                        return None;
                    }
                };
                let count: CountFn = match resolve(module, b"ADL2_Adapter_NumberOfAdapters_Get\0") {
                    Some(f) => f,
                    None => {
                        FreeLibrary(module);
                        return None;
                    }
                };
                let info: InfoFn = match resolve(module, b"ADL2_Adapter_AdapterInfo_Get\0") {
                    Some(f) => f,
                    None => {
                        FreeLibrary(module);
                        return None;
                    }
                };
                let query: QueryFn = match resolve(module, b"ADL2_New_QueryPMLogData_Get\0") {
                    Some(f) => f,
                    None => {
                        FreeLibrary(module);
                        return None;
                    }
                };

                let mut ctx: *mut c_void = std::ptr::null_mut();
                if create(adl_alloc, 1, &mut ctx) != 0 || ctx.is_null() {
                    FreeLibrary(module);
                    return None;
                }

                let mut adapter_count: i32 = 0;
                if count(ctx, &mut adapter_count) != 0 || adapter_count <= 0 {
                    destroy(ctx);
                    FreeLibrary(module);
                    return None;
                }
                let mut adapters: Vec<AdapterInfo> = vec![
                    AdapterInfo {
                        size: std::mem::size_of::<AdapterInfo>() as i32,
                        adapter_index: 0,
                        udid: [0; 256],
                        bus_number: 0,
                        device_number: 0,
                        function_number: 0,
                        vendor_id: 0,
                        adapter_name: [0; 256],
                        display_name: [0; 256],
                        present: 0,
                        exist: 0,
                        driver_path: [0; 256],
                        driver_path_ext: [0; 256],
                        pnp_string: [0; 256],
                        os_display_index: 0,
                    };
                    adapter_count as usize
                ];
                let bytes = (adapter_count as usize * std::mem::size_of::<AdapterInfo>()) as i32;
                if info(ctx, adapters.as_mut_ptr(), bytes) != 0 {
                    destroy(ctx);
                    FreeLibrary(module);
                    return None;
                }
                // A hybrid laptop can list the integrated adapter first, and
                // only one of them answers the die sensor, so keep them all.
                let present: Vec<i32> = adapters
                    .iter()
                    .filter(|a| a.present != 0)
                    .map(|a| a.adapter_index)
                    .collect();
                if present.is_empty() {
                    destroy(ctx);
                    FreeLibrary(module);
                    return None;
                }

                Some(Self {
                    module,
                    ctx,
                    adapters: present,
                    destroy,
                    query,
                })
            }
        }

        /// GPU die temperature in °C, when the driver reports one.
        pub fn read(&self) -> Option<f32> {
            for &adapter in &self.adapters {
                let mut data = PmlogData {
                    size: std::mem::size_of::<PmlogData>() as i32,
                    sensors: [SensorData { supported: 0, value: 0 }; 256],
                };
                if unsafe { (self.query)(self.ctx, adapter, &mut data) } != 0 {
                    continue;
                }
                let sensor = data.sensors[SENSOR_EDGE_TEMP];
                if sensor.supported != 0 && (1..=150).contains(&sensor.value) {
                    return Some(sensor.value as f32);
                }
            }
            None
        }
    }

    impl Drop for GpuTemp {
        fn drop(&mut self) {
            unsafe {
                (self.destroy)(self.ctx);
                FreeLibrary(self.module);
            }
        }
    }
}

#[cfg(not(windows))]
mod imp {
    pub struct GpuTemp;

    impl GpuTemp {
        pub fn new() -> Option<Self> {
            None
        }

        pub fn read(&self) -> Option<f32> {
            None
        }
    }
}

pub use imp::GpuTemp;
