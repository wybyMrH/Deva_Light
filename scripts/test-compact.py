"""Run with Python Playwright and Chromium installed, from the repository root."""
import mimetypes
from pathlib import Path

from playwright.sync_api import sync_playwright

with sync_playwright() as pw:
    browser = pw.chromium.launch()
    page = browser.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.set_default_timeout(3000)

    def serve(route):
        path = Path("src") / route.request.url.split("/")[-1]
        if path.is_file():
            route.fulfill(path=str(path), content_type=mimetypes.guess_type(path)[0])
        else:
            route.abort()

    page.route("http://localhost/**", serve)
    page.add_init_script("""
      window.listeners = {};
      window.calls = [];
      const all = ['InvarSCD','Stocksenses','Dense_Observation_Toolkit_Desktop_2026',
        'Research','Notes','Dev'].map((name,i)=>({
          project_id:'id'+i, project_label:name, status:i===1?'Waiting':'Working',
          sessions:[{session_id:'ses'+i,tool:'Codex',status:i===1?'Waiting':'Working',
            observation:{retrying:i===0},subagents:i===0?[{id:'a',name:'Atlas'}]:[]}]
        }));
      window.states=all;
      window.count=n=>{states=all.slice(0,n);listeners['state-changed']({payload:states})};
      window.mode=displayMode=>listeners['config-changed']({payload:{displayMode}});
      window.__TAURI__={
        event:{listen:(k,cb)=>listeners[k]=cb,emitTo:async()=>{}},
        webviewWindow:{getCurrentWebviewWindow:()=>({
          scaleFactor:async()=>1,startDragging:async()=>calls.push('drag')
        })},
        core:{invoke:async(cmd,args)=>{
          if(cmd==='get_lights')return states;
          if(cmd==='get_ui_config')return {displayMode:'compact'};
          if(cmd==='resize_main_window')window.size=args;
          calls.push([cmd,args]);
        }}
      };
    """)
    page.goto("http://localhost/index.html")
    rows = page.locator("#projects .project-row:visible")
    page.wait_for_function("window.size?.height===156")
    assert rows.count() == 6
    assert page.locator(".traffic-light:visible,.drawer-header:visible,.session-badge:visible").count() == 0
    assert page.locator("#projects .drawer-content").evaluate("e=>e.scrollHeight>e.clientHeight")
    assert page.locator(".project-name.overflow-name").count() == 1
    assert page.locator("#projects .project-name").first.evaluate("e=>e.scrollWidth<=e.clientWidth+1")
    assert page.locator("#projects").evaluate("""e=>{
        const text=e.querySelectorAll(".project-name span")[0];
        return Math.abs(e.offsetWidth-text.offsetWidth-48)<=1;
    }""")
    # The brighter halo stays inside the waiting row, leaving the text alone.
    assert rows.first.evaluate("""row=>{
        const pulse=row.getAnimations().find(a=>a.animationName==='row-alert');
        pulse.pause();
        const sample=t=>{
          pulse.currentTime=t;
          const label=getComputedStyle(row.querySelector('.project-name'));
          return [getComputedStyle(row).boxShadow,label.color,label.opacity];
        };
        const [peak,quiet]=[sample(0),sample(475)];
        return pulse.effect.getTiming().duration===950 && peak[0]!==quiet[0] &&
          peak[0].includes("inset") && peak[1]===quiet[1] && peak[2]===quiet[2] &&
          getComputedStyle(row.parentNode.nextElementSibling.firstElementChild).boxShadow==="none";
    }""")
    def check_marquee(selector):
        page.wait_for_function("""s=>document.querySelector(s)?.firstElementChild
            ?.getAnimations().some(a=>a.animationName==='read-name')""", arg=selector)
        assert page.locator(selector).first.evaluate("""box=>{
            const text=box.firstElementChild;
            const anim=text.getAnimations().find(a=>a.animationName==='read-name');
            anim.pause();
            anim.currentTime=anim.effect.getTiming().duration;
            return Math.abs(text.getBoundingClientRect().right-box.getBoundingClientRect().right)<1.5;
        }""")
    check_marquee("#projects .project-name.overflow-name")
    alert = page.locator(".project-indicator.retrying")
    colors = alert.evaluate("""el=>{
        const pulse=el.getAnimations({subtree:true}).find(a=>a.animationName==='retry-colors');
        pulse.pause();
        return [0,800].map(t=>{
          pulse.currentTime=t;
          return getComputedStyle(el,'::before').backgroundColor;
        });
    }""")
    assert colors == ["rgb(223, 81, 73)", "rgb(33, 169, 117)"]
    alert.click()
    assert page.locator(".project-indicator.retrying").count() == 0
    for n, height in [(4,156),(1,76),(0,76),(2,92)]:
        page.evaluate("n=>count(n)", n)
        page.wait_for_function("h=>size.height===h", arg=height)
        page.set_viewport_size(page.evaluate("size"))
        assert rows.count() == n
        assert not page.locator(".traffic-light:visible").count()
    name = page.locator("#projects .project-name").last
    page.evaluate("states[0].sessions[0].subagents[0].name='Long agent name '.repeat(4); count(2)")
    name.click()
    page.locator(".project-agents:visible").wait_for()
    check_marquee("#projects .project-agents:not([hidden]) div")
    page.evaluate("window.dispatchEvent(new Event('blur'))")
    assert rows.count() == 2 and not page.locator(".project-agents:visible").count()
    name.click(button="right")
    page.wait_for_function("size.height>250")
    page.set_viewport_size(page.evaluate("size"))
    page.locator("#menu button.destructive").click()
    assert page.evaluate("calls.some(([cmd,a])=>cmd==='remove_light' && a.projectId==='id0')")
    assert rows.first.evaluate("el=>el.classList.contains('attention')")
    page.locator("#projects .project-indicator").first.click()
    assert not rows.first.evaluate("el=>el.classList.contains('attention')")
    assert rows.first.inner_text() == 'Stocksenses'
    assert not page.evaluate("calls.some(([cmd,a])=>cmd==='confirm_light' && a.projectId==='id1')")
    name.hover()
    page.mouse.down()
    page.mouse.move(180,30)
    page.mouse.up()
    assert page.evaluate("calls.includes('drag')")
    assert not page.locator(".project-agents:visible").count()
    box = page.locator("#projects").bounding_box()
    # The left gutter is draggable without hitting the status button.
    page.mouse.move(box["x"] + 7, box["y"] + 19)
    page.mouse.down()
    page.mouse.move(box["x"] + 28, box["y"] + 19)
    page.mouse.up()
    assert page.evaluate("calls.filter(c=>c==='drag').length") == 2
    page.evaluate("mode('parallel')")
    page.wait_for_function("document.querySelectorAll('#lights-container:not([hidden]) [data-project-id]').length===2")
    assert not rows.count()
    page.evaluate("mode('compact')")
    name.wait_for()
    assert rows.count() == 2
    page.evaluate("""listeners["config-changed"]({payload:{displayMode:"parallel",theme:"mist",taskbarDocked:true}})""")
    page.locator("#dock:visible").wait_for()
    assert page.locator("#dock .project-name").inner_text() == "Stocksenses"
    assert not rows.count()
    page.locator("#dock .project-name").click()
    assert rows.count() == 2
    page.keyboard.press("Escape")
    assert not rows.count()
    assert page.evaluate('document.documentElement.dataset.theme') == 'mist'
    page.evaluate("""document.querySelector('#dock').dispatchEvent(new WheelEvent("wheel",{deltaY:1}))""")
    assert page.locator("#dock .project-name").inner_text() == "InvarSCD"
    page.evaluate("states[0].sessions[0].observation.retrying=false;count(2)")
    dock_animation = lambda: page.locator("#dock").evaluate("el=>getComputedStyle(el).animationName")
    assert dock_animation() == "working-glow"
    page.evaluate("states[0].status='Error';count(2)")
    assert dock_animation() == "row-alert"
    page.evaluate("states[0].status='Done';count(2)")
    assert dock_animation() == "none"
    page.evaluate("states[0].status='Working';count(2)")
    page.evaluate("""delete states[0].sessions[0].observation;states[0].sessions[0].subagents=[];
        states[0].sessions[0].task_name='首次命名';count(2)""")
    assert page.locator("#dock .project-name").inner_text() == "首次命名"
    page.evaluate("mode('compact')")
    page.evaluate("states[0].sessions[0].task_name='新标题';count(2)")
    assert rows.last.inner_text() == "新标题"
    assert rows.last.evaluate("el=>getComputedStyle(el).animationName") == "none"
    page.evaluate("states[0].status='Error';count(2)")
    assert rows.last.evaluate("el=>getComputedStyle(el).animationName") == "row-alert"
    page.evaluate("states[0].status='Working';count(2)")
    page.evaluate("mode('parallel')")
    first = page.locator('.traffic-light[data-project-id=id0] .light-label')
    assert first.inner_text() == "新标题"
    page.evaluate("""states[0].sessions.push({session_id:'new',tool:'Codex',
        task_name:'另一个会话',status:'Working'});count(2)""")
    assert first.inner_text() == "InvarSCD"
    assert "另一个会话" in first.get_attribute("title")
    page.set_viewport_size({"width":860,"height":640})
    page.evaluate("states[0].sessions[1].task_name='很长的会话标题'.repeat(6);count(2)")
    page.locator('[data-project-id=id0].traffic-light .session-badge').click()
    check_marquee("#drawer .session-name.overflow-name")
    page.emulate_media(reduced_motion="reduce")
    assert not page.locator('#drawer .session-name.overflow-name span').first.evaluate("el=>el.getAnimations().length")

    page.add_init_script("""
      window.ui={displayMode:"compact",theme:"pearl",taskbarSupported:true,taskbarSnapEnabled:true};
      window.__TAURI__.core.invoke=async(cmd,args)=>{
        if(cmd==="get_ui_config")return ui;
        if(cmd==="set_display_mode")return ui={...ui,displayMode:args.mode};
        if(cmd==="set_appearance"){
          if(args.theme==="lilac")throw Error("write failed");
          return ui={...ui,...args};
        }
        if(cmd==="collector_health")return [];
        return {};
      };
    """)
    page.goto("http://localhost/settings.html")
    assert page.locator('[name=display-mode]:checked').input_value() == "compact"
    page.locator('[value=parallel] + span').click()
    assert page.evaluate('ui.displayMode') == "parallel"
    page.locator('button[data-theme=apricot]').click()
    page.locator('button[data-theme=lilac]').click()
    assert page.evaluate('document.documentElement.dataset.theme') == "apricot"
    assert page.locator('button[data-theme=apricot]').get_attribute("aria-pressed") == "true"
    assert not errors, errors
    browser.close()
