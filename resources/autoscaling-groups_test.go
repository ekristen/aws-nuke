package resources

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/autoscaling"
	autoscalingtypes "github.com/aws/aws-sdk-go-v2/service/autoscaling/types"

	libsettings "github.com/ekristen/libnuke/pkg/settings"
)

type mockAutoScalingGroupClient struct {
	mock.Mock
}

func (m *mockAutoScalingGroupClient) DescribeAutoScalingGroups(ctx context.Context, params *autoscaling.DescribeAutoScalingGroupsInput,
	_ ...func(*autoscaling.Options)) (*autoscaling.DescribeAutoScalingGroupsOutput, error) {
	args := m.Called(ctx, params)
	out, _ := args.Get(0).(*autoscaling.DescribeAutoScalingGroupsOutput)
	return out, args.Error(1)
}

func (m *mockAutoScalingGroupClient) UpdateAutoScalingGroup(ctx context.Context, params *autoscaling.UpdateAutoScalingGroupInput,
	_ ...func(*autoscaling.Options)) (*autoscaling.UpdateAutoScalingGroupOutput, error) {
	return &autoscaling.UpdateAutoScalingGroupOutput{}, m.Called(ctx, params).Error(0)
}

func (m *mockAutoScalingGroupClient) DeleteAutoScalingGroup(ctx context.Context, params *autoscaling.DeleteAutoScalingGroupInput,
	_ ...func(*autoscaling.Options)) (*autoscaling.DeleteAutoScalingGroupOutput, error) {
	return &autoscaling.DeleteAutoScalingGroupOutput{}, m.Called(ctx, params).Error(0)
}

func Test_Mock_AutoScalingGroup_List(t *testing.T) {
	svc := new(mockAutoScalingGroupClient)
	created := time.Date(2026, 1, 22, 3, 4, 5, 0, time.UTC)
	svc.On("DescribeAutoScalingGroups", t.Context(), &autoscaling.DescribeAutoScalingGroupsInput{}).
		Return(&autoscaling.DescribeAutoScalingGroupsOutput{
			AutoScalingGroups: []autoscalingtypes.AutoScalingGroup{{
				AutoScalingGroupName: aws.String("workers"),
				CreatedTime:          &created,
				DeletionProtection:   autoscalingtypes.DeletionProtectionPreventForceDeletion,
				Tags: []autoscalingtypes.TagDescription{
					{Key: aws.String("env"), Value: aws.String("test")},
				},
			}},
			NextToken: aws.String("page-2"),
		}, nil).Once()
	svc.On("DescribeAutoScalingGroups", t.Context(), &autoscaling.DescribeAutoScalingGroupsInput{NextToken: aws.String("page-2")}).
		Return(&autoscaling.DescribeAutoScalingGroupsOutput{
			AutoScalingGroups: []autoscalingtypes.AutoScalingGroup{{AutoScalingGroupName: aws.String("web")}},
		}, nil).Once()

	lister := AutoScalingGroupLister{svc: svc}
	groups, err := lister.List(t.Context(), testListerOpts)
	require.NoError(t, err)
	require.Len(t, groups, 2)
	group := groups[0].(*AutoScalingGroup)
	assert.Equal(t, "workers", group.String())
	assert.Equal(t, "web", groups[1].(*AutoScalingGroup).String())
	props := group.Properties()
	assert.Equal(t, "workers", props.Get("Name"))
	assert.Equal(t, created.String(), props.Get("CreatedTime"))
	assert.Equal(t, "test", props.Get("tag:env"))
	assert.Equal(t, "prevent-force-deletion", props.Get("DeletionProtection"))
	svc.AssertExpectations(t)
}

func Test_Mock_AutoScalingGroup_List_Error(t *testing.T) {
	svc := new(mockAutoScalingGroupClient)
	listErr := errors.New("describe failed")
	svc.On("DescribeAutoScalingGroups", t.Context(), mock.Anything).Return(nil, listErr).Once()

	lister := AutoScalingGroupLister{svc: svc}
	groups, err := lister.List(t.Context(), testListerOpts)
	assert.ErrorIs(t, err, listErr)
	assert.Nil(t, groups)
	svc.AssertExpectations(t)
}

func Test_Mock_AutoScalingGroup_Remove(t *testing.T) {
	enabled := &libsettings.Setting{"DisableDeletionProtection": true}
	disabled := &libsettings.Setting{"DisableDeletionProtection": false}
	preventForce := autoscalingtypes.DeletionProtectionPreventForceDeletion
	preventAll := autoscalingtypes.DeletionProtectionPreventAllDeletion
	updateErr := errors.New("update failed")
	deleteErr := errors.New("delete failed")

	for _, tc := range []struct {
		name       string
		protection autoscalingtypes.DeletionProtection
		settings   *libsettings.Setting
		wantUpdate bool
		updateErr  error
		deleteErr  error
	}{
		{name: "empty", settings: enabled},
		{name: "none", protection: autoscalingtypes.DeletionProtectionNone, settings: enabled},
		{name: "prevent force deletion", protection: preventForce, settings: enabled, wantUpdate: true},
		{name: "prevent all deletion", protection: preventAll, settings: enabled, wantUpdate: true},
		{name: "setting disabled", protection: preventForce, settings: disabled, deleteErr: deleteErr},
		{name: "setting unset", protection: preventAll, settings: &libsettings.Setting{}, deleteErr: deleteErr},
		{name: "nil settings", protection: preventAll, deleteErr: deleteErr},
		{name: "update fails", protection: preventAll, settings: enabled, wantUpdate: true, updateErr: updateErr},
		{name: "delete fails after update", protection: preventForce, settings: enabled, wantUpdate: true, deleteErr: deleteErr},
	} {
		t.Run(tc.name, func(t *testing.T) {
			svc := new(mockAutoScalingGroupClient)
			svc.Test(t)
			group := &AutoScalingGroup{svc: svc, Name: aws.String("workers"), DeletionProtection: tc.protection}
			group.Settings(tc.settings)

			var calls []*mock.Call
			if tc.wantUpdate {
				calls = append(calls, svc.On("UpdateAutoScalingGroup", t.Context(), &autoscaling.UpdateAutoScalingGroupInput{
					AutoScalingGroupName: group.Name,
					DeletionProtection:   autoscalingtypes.DeletionProtectionNone,
				}).Return(tc.updateErr).Once())
			}
			if tc.updateErr == nil {
				calls = append(calls, svc.On("DeleteAutoScalingGroup", t.Context(), &autoscaling.DeleteAutoScalingGroupInput{
					AutoScalingGroupName: group.Name,
					ForceDelete:          aws.Bool(true),
				}).Return(tc.deleteErr).Once())
			}
			mock.InOrder(calls...)

			err := group.Remove(t.Context())
			if tc.updateErr != nil {
				assert.ErrorIs(t, err, tc.updateErr)
			} else {
				assert.ErrorIs(t, err, tc.deleteErr)
			}
			svc.AssertExpectations(t)
		})
	}
}
