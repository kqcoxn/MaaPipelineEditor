package runtime

import (
	"fmt"
	"time"

	maa "github.com/MaaXYZ/maa-framework-go/v4"
	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/debug/protocol"
	"github.com/kqcoxn/MaaPipelineEditor/LocalBridge/internal/mfw"
)

func (r *Runtime) Stop() error {
	r.mu.Lock()
	defer r.mu.Unlock()

	if r.adapter == nil || r.stopJob != nil {
		return nil
	}
	job, err := r.adapter.RequestStop()
	if err == nil {
		r.stopJob = job
	}
	return err
}

func (r *Runtime) Wait() Result {
	r.mu.Lock()
	defer r.mu.Unlock()

	r.waitUntilIdleLocked()
	if r.taskJob == nil {
		return Result{Status: "invalid", Err: fmt.Errorf("任务尚未提交或 runtime 已释放")}
	}
	status := r.taskJob.Status()
	err := r.taskJob.Error()
	ok := status.Success() && err == nil
	if !ok && !status.Cancelled() && err == nil && r.virtualDisplay != nil {
		if scErr := r.virtualDisplay.LastScreencapError(); scErr != nil {
			err = fmt.Errorf("虚拟显示器调试截图失败: %w", scErr)
		} else if actErr := r.virtualDisplay.LastActionError(); actErr != nil {
			err = fmt.Errorf("虚拟显示器调试动作失败: %w", actErr)
		}
	}
	return Result{
		Status:    status.String(),
		OK:        ok,
		Cancelled: status.Cancelled(),
		Err:       err,
	}
}

// 调用和返回时均持有 r.mu；等待期间释放锁，允许 Stop 及时提交请求。
// PostStop 会清空原任务的完成状态，使其 Wait 提前返回，此时原生回调仍可运行。
// 必须同时确认停止任务完成和 Tasker 空闲，才能移除回调、销毁对象或归还执行权。
func (r *Runtime) waitUntilIdleLocked() {
	for r.adapter != nil {
		tasker := r.adapter.GetTasker()
		if nativeJobFinished(r.taskJob) && nativeJobFinished(r.stopJob) && (tasker == nil || !tasker.Running()) {
			return
		}
		r.mu.Unlock()
		time.Sleep(20 * time.Millisecond)
		r.mu.Lock()
	}
}

func nativeJobFinished(job *maa.TaskJob) bool {
	if job == nil {
		return true
	}
	status := job.Status()
	return status.Done() || status.Invalid()
}

func (r *Runtime) Destroy() {
	r.mu.Lock()
	defer r.mu.Unlock()

	// 销毁也执行同一检查，覆盖启动失败回收，以及 Wait 返回后才收到 Stop 的竞态。
	r.waitUntilIdleLocked()
	if r.adapter == nil {
		return
	}
	if r.contextSinkID > 0 {
		r.adapter.RemoveContextSink(r.contextSinkID)
	}
	if r.taskerSinkID > 0 {
		r.adapter.RemoveTaskerSink(r.taskerSinkID)
	}
	r.adapter.Destroy()
	r.adapter = nil
	if r.virtualDisplay != nil {
		_ = mfw.DestroyController(r.virtualDisplay.Controller)
		r.virtualDisplay = nil
	}
	if r.sandboxCleanup != nil {
		r.sandboxCleanup()
		r.sandboxCleanup = nil
	}
	r.taskJob = nil
	r.stopJob = nil
	restoreDefaultObservationPolicy()
	// Pool 拥有 Agent 连接及借用 Resource 的生命周期，单次运行结束时不释放它们。
	r.agentClients = nil
}

func applyDebugObservationPolicy(policy protocol.ArtifactPolicy) {
	_ = maa.SetRecoImageRaw(policy.IncludeRawImage)
	_ = maa.SetRecoImageDraws(policy.IncludeDrawImage)
	_ = maa.SetCaptureConfig(policy.CaptureConfig)
	if policy.ImageCacheBytes > 0 {
		_ = maa.SetRecoImageCacheBytes(policy.ImageCacheBytes)
	}
}

func restoreDefaultObservationPolicy() {
	_ = maa.SetRecoImageRaw(true)
	_ = maa.SetRecoImageDraws(true)
	_ = maa.SetCaptureConfig(false)
}
