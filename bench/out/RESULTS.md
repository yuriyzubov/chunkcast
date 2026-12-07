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
