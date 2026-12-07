# Results: step 1 of the design notes

Step 1 of [../../docs/design.md](../../docs/design.md#build-order): one 128³ float32 chunk with
a halo of 4 sigma through a Gaussian filter, in (a) Pyodide alone (scipy), (b) Python in
Pyodide calling a WebGPU shader (option 4), and (c) the shader alone (option 2). The data is
[step1.json](step1.json): every run, the GPU and the browser. The page is
[../gpu.html](../gpu.html); the figures are made by [../plot.py](../plot.py).

Run 2026-12-07: Chrome 157 on an Apple GPU (Metal 3). b and c agree with scipy to within
5e-7 at every sigma.

| figure | question | answer | status |
| --- | --- | --- | --- |
| [fig1_time_vs_sigma.png](fig1_time_vs_sigma.png) | Is the GPU faster than Pyodide for one chunk, and does Python cost much on top of the GPU? | Yes at every sigma: b is 4.6 times faster than a at sigma 0.5 (3.7 against 17 ms) and 115 times at sigma 16 (18.4 against 2117 ms); b is 0.4 to 0.8 ms slower than c. | current |
| [fig2_parts.png](fig2_parts.png) | Where does the GPU's time go: in the copies, in the shader, or in Python? | In the copies and the shader: at sigma 16 the copy to the GPU takes 9.8 ms and the shader 7.3 ms of 18.5; the Python call takes 0.1 to 0.2 ms. | current |

## Step 2 check: run_sync (JSPI) against await

[step2_jspi.json](step2_jspi.json), 2026-12-07, the same browser and GPU, option b's Python
waiting for the GPU with `await` (a coroutine) or with `pyodide.ffi.run_sync` (JSPI, the
function called with `callPromising`). No figure: the table is the answer.

Question: does run_sync work in this browser, and does waiting for the GPU with it cost
more than with await? Answer: it works (JSPI: yes), agrees with scipy to within 5e-7, and
costs the same: the medians differ by less than 1 ms, both ways, within the spread of the
runs. Status: current.

| sigma | b, await | b-sync, run_sync | b-sync − b |
| --- | --- | --- | --- |
| 0.5 | 3.6 ms | 3.4 ms | −0.2 ms |
| 1 | 3.8 ms | 3.3 ms | −0.5 ms |
| 2 | 4.3 ms | 3.8 ms | −0.5 ms |
| 4 | 5.3 ms | 4.8 ms | −0.5 ms |
| 8 | 8.9 ms | 8.0 ms | −0.9 ms |
| 16 | 18.0 ms | 18.6 ms | +0.6 ms |

## Step 1, repeated

[step1_repeat.json](step1_repeat.json), 2026-12-07, 32 minutes after step1.json, the same
browser and GPU: every median within 1 ms of the first run's (a within 7 ms of 2117 at sigma
16). The figures are of the first run. Status: current, a check of the first.
